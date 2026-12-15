import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.module';

export interface ResolvedPrice {
  /** Harga tiket sebelum voucher, string rupiah (mis. "30000"). */
  harga: string;
  /** Label harga khusus (mis. "IF23"); null = harga normal TICKET_PRICE. */
  kategori: string | null;
}

/**
 * Penentu harga tiket per NIM: NIM yang terdaftar di tabel harga_khusus mendapat
 * harga khusus (mis. IF23 = 30.000), selain itu TICKET_PRICE.
 */
@Injectable()
export class PricingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async resolve(nim: string): Promise<ResolvedPrice> {
    const normal = this.config.get<string>('ticketPrice')!;
    const special = await this.prisma.hargaKhusus.findUnique({
      where: { nim },
      select: { harga: true, label: true },
    });
    if (!special) return { harga: normal, kategori: null };
    return { harga: special.harga.toFixed(0), kategori: special.label };
  }
}
