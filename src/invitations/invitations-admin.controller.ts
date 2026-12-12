import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Request,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { Roles } from '../common/decorators/roles.decorator';
import { ROLES } from '../common/constants';
import { JwtPayload } from '../common/interfaces/jwt-payload';
import { InvitationsService } from './invitations.service';
import {
  CreateBulkInvitationsDto,
  CreateInvitationDto,
  ListInvitationsQuery,
} from './dto/create-invitation.dto';

@ApiTags('admin-invitations')
@ApiBearerAuth()
@Roles(ROLES.ADMIN, ROLES.SUPERADMIN)
@Controller('admin/invitations')
export class InvitationsAdminController {
  constructor(private readonly invitations: InvitationsService) {}

  @Post()
  @ApiOperation({ summary: 'Generate 1 tiket QR tamu undangan tanpa bayar (instan)' })
  create(@Body() dto: CreateInvitationDto, @Request() req: { user: JwtPayload }) {
    return this.invitations.create(dto, { adminId: req.user.sub, email: req.user.email });
  }

  @Post('bulk')
  @ApiOperation({ summary: 'Generate banyak tiket QR tamu undangan sekaligus (1–100 tamu)' })
  createBulk(@Body() dto: CreateBulkInvitationsDto, @Request() req: { user: JwtPayload }) {
    return this.invitations.createBulk(dto.items, { adminId: req.user.sub, email: req.user.email });
  }

  @Get()
  @ApiOperation({ summary: 'Daftar tiket tamu undangan (filter status & pencarian)' })
  list(@Query() query: ListInvitationsQuery) {
    return this.invitations.list({
      status: query.status,
      q: query.q,
      page: query.page ?? 1,
      pageSize: Math.min(query.pageSize ?? 20, 100),
    });
  }

  @Get(':id')
  @ApiOperation({ summary: 'Detail tiket tamu undangan beserta QR data URL' })
  detail(@Param('id', ParseIntPipe) id: number) {
    return this.invitations.detail(id);
  }

  @Get(':id/qr')
  @ApiOperation({ summary: 'Unduh gambar QR PNG tiket tamu undangan' })
  async downloadQr(@Param('id', ParseIntPipe) id: number, @Res() res: Response) {
    const { filename, buffer } = await this.invitations.getQrPng(id);
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  }

  @Get(':id/ticket-pdf')
  @ApiOperation({ summary: 'Unduh PDF tiket QR tamu undangan (siap dibagikan ke tamu)' })
  async downloadPdf(@Param('id', ParseIntPipe) id: number, @Res() res: Response) {
    const { filename, buffer } = await this.invitations.getTicketPdf(id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  }

  @Patch(':id/revoke')
  @ApiOperation({ summary: 'Batalkan tiket tamu undangan (hanya jika belum check-in)' })
  async revoke(@Param('id', ParseIntPipe) id: number, @Request() req: { user: JwtPayload }) {
    const updated = await this.invitations.revoke(id, {
      adminId: req.user.sub,
      email: req.user.email,
    });
    return { id: updated.id, kodeTiket: updated.kodeTiket, statusTiket: updated.statusTiket };
  }
}
