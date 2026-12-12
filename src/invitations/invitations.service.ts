import { HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, TiketUndangan } from '@prisma/client';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.module';
import { INVITATION_STATUS } from '../common/constants';
import { generateKodeUndangan } from '../common/utils/kode-tiket';
import { QrService } from '../fulfillment/qr.service';
import { PdfService } from '../fulfillment/pdf.service';
import { DiscordService } from '../discord/discord.service';
import { CreateInvitationDto } from './dto/create-invitation.dto';

export interface InvitationWithQr extends TiketUndangan {
  qrDataUrl: string;
}

export interface InvitationActor {
  adminId: number;
  email: string;
}

/**
 * Manajemen tiket tamu undangan (tanpa pembayaran & tanpa pengiriman email).
 * Admin langsung generate → status ISSUED + qrToken siap diunduh PDF/PNG dan di-scan.
 */
@Injectable()
export class InvitationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly qr: QrService,
    private readonly pdf: PdfService,
    private readonly discord: DiscordService,
  ) {}

  async create(dto: CreateInvitationDto, actor: InvitationActor): Promise<InvitationWithQr> {
    const created = await this.createOneWithRetry(dto, actor.adminId);
    const qrDataUrl = await this.qr.toDataUrl(created.qrToken);

    this.discord.logInfo('UNDANGAN_DIBUAT', {
      kode: created.kodeTiket,
      nama: created.nama,
      ...(created.instansi ? { instansi: created.instansi } : {}),
      oleh: actor.email,
    });

    return { ...created, qrDataUrl };
  }

  async createBulk(
    items: CreateInvitationDto[],
    actor: InvitationActor,
  ): Promise<{ count: number; data: InvitationWithQr[] }> {
    const data: InvitationWithQr[] = [];
    for (const item of items) {
      const created = await this.createOneWithRetry(item, actor.adminId);
      const qrDataUrl = await this.qr.toDataUrl(created.qrToken);
      data.push({ ...created, qrDataUrl });
    }

    this.discord.logInfo('UNDANGAN_BULK_DIBUAT', {
      jumlah: data.length,
      oleh: actor.email,
    });

    return { count: data.length, data };
  }

  async list(params: { status?: string; q?: string; page: number; pageSize: number }) {
    const where: Prisma.TiketUndanganWhereInput = {
      ...(params.status ? { statusTiket: params.status } : {}),
      ...(params.q
        ? {
            OR: [
              { nama: { contains: params.q } },
              { instansi: { contains: params.q } },
              { keterangan: { contains: params.q } },
              { kodeTiket: { contains: params.q } },
            ],
          }
        : {}),
    };

    const [data, total] = await this.prisma.$transaction([
      this.prisma.tiketUndangan.findMany({
        where,
        orderBy: { id: 'desc' },
        skip: (params.page - 1) * params.pageSize,
        take: params.pageSize,
        include: {
          pembuat: { select: { id: true, nama: true } },
          checkedByAdmin: { select: { id: true, nama: true } },
        },
      }),
      this.prisma.tiketUndangan.count({ where }),
    ]);

    return { data, meta: { total, page: params.page, pageSize: params.pageSize } };
  }

  async detail(id: number) {
    const undangan = await this.prisma.tiketUndangan.findUnique({
      where: { id },
      include: {
        pembuat: { select: { id: true, nama: true, email: true } },
        checkedByAdmin: { select: { id: true, nama: true, email: true } },
      },
    });
    if (!undangan) throw new NotFoundException('Tiket undangan tidak ditemukan.');
    const qrDataUrl = await this.qr.toDataUrl(undangan.qrToken);
    return { ...undangan, qrDataUrl };
  }

  async getQrPng(id: number): Promise<{ filename: string; buffer: Buffer }> {
    const undangan = await this.findActiveOrCheckedInOrThrow(id);
    const buffer = await this.qr.toPngBuffer(undangan.qrToken);
    return { filename: `${undangan.kodeTiket}.png`, buffer };
  }

  async getTicketPdf(id: number): Promise<{ filename: string; buffer: Buffer }> {
    const undangan = await this.findActiveOrCheckedInOrThrow(id);
    const qrPng = await this.qr.toPngBuffer(undangan.qrToken);
    const buffer = await this.pdf.buildInvitationPdf(undangan, qrPng);
    return { filename: `${undangan.kodeTiket}.pdf`, buffer };
  }

  async revoke(id: number, actor: InvitationActor): Promise<TiketUndangan> {
    const undangan = await this.prisma.tiketUndangan.findUnique({ where: { id } });
    if (!undangan) throw new NotFoundException('Tiket undangan tidak ditemukan.');
    if (undangan.statusTiket === INVITATION_STATUS.CHECKED_IN) {
      throw new HttpException(
        {
          statusCode: 409,
          code: 'SUDAH_CHECKIN',
          message: 'Tiket undangan sudah di-check-in dan tidak bisa dibatalkan.',
        },
        HttpStatus.CONFLICT,
      );
    }
    if (undangan.statusTiket === INVITATION_STATUS.REVOKED) {
      throw new HttpException(
        {
          statusCode: 409,
          code: 'SUDAH_DIBATALKAN',
          message: 'Tiket undangan sudah berstatus dibatalkan.',
        },
        HttpStatus.CONFLICT,
      );
    }

    const updated = await this.prisma.tiketUndangan.update({
      where: { id },
      data: { statusTiket: INVITATION_STATUS.REVOKED },
    });

    this.discord.logInfo('UNDANGAN_DIBATALKAN', {
      kode: updated.kodeTiket,
      nama: updated.nama,
      oleh: actor.email,
    });

    return updated;
  }

  private async findActiveOrCheckedInOrThrow(id: number): Promise<TiketUndangan> {
    const undangan = await this.prisma.tiketUndangan.findUnique({ where: { id } });
    if (!undangan) throw new NotFoundException('Tiket undangan tidak ditemukan.');
    if (undangan.statusTiket === INVITATION_STATUS.REVOKED) {
      throw new HttpException(
        {
          statusCode: 409,
          code: 'UNDANGAN_DIBATALKAN',
          message: 'Tiket undangan sudah dibatalkan.',
        },
        HttpStatus.CONFLICT,
      );
    }
    return undangan;
  }

  private async createOneWithRetry(
    dto: CreateInvitationDto,
    adminId: number,
    retriesLeft = 2,
  ): Promise<TiketUndangan> {
    try {
      return await this.prisma.tiketUndangan.create({
        data: {
          nama: dto.nama.trim(),
          instansi: dto.instansi?.trim() || null,
          keterangan: dto.keterangan?.trim() || null,
          kodeTiket: generateKodeUndangan(),
          qrToken: randomBytes(32).toString('hex'),
          statusTiket: INVITATION_STATUS.ISSUED,
          dibuatOleh: adminId,
        },
      });
    } catch (err) {
      if (
        retriesLeft > 0 &&
        (err as { code?: string })?.code === 'P2002' &&
        (err as { meta?: { target?: string[] } })?.meta?.target?.includes('kode_tiket')
      ) {
        return this.createOneWithRetry(dto, adminId, retriesLeft - 1);
      }
      throw err;
    }
  }
}
