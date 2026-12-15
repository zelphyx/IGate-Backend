import { HttpException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { OrdersService } from './orders.service';
import { TurnstileService } from './turnstile.service';
import { PricingService } from './pricing.service';
import { PrismaService } from '../prisma/prisma.module';
import { DiscordService } from '../discord/discord.service';
import { PaymentsService } from '../payments/payments.service';
import { VouchersService } from '../vouchers/vouchers.service';
import { DokuClient } from '../payments/doku/doku.types';
import { BelibayarError } from '../payments/belibayar/belibayar.types';
import { TICKET_PAYMENT_STATUS } from '../common/constants';

// @nestjs/event-emitter ESM — di-mock menjadi kelas CJS biasa untuk DI (ts-jest hoist jest.mock)
jest.mock('@nestjs/event-emitter', () => ({ EventEmitter2: class EventEmitter2 {} }));

describe('OrdersService (T4+T8)', () => {
  let service: OrdersService;
  /* eslint-disable @typescript-eslint/no-explicit-any */
  let tx: any;
  let prisma: any;
  let doku: {
    createTransaction: jest.Mock;
    createQrisTransaction: jest.Mock;
    getTransactionDetail: jest.Mock;
    getChargeTransactionDetail: jest.Mock;
  };
  let discord: { logInfo: jest.Mock; logWarn: jest.Mock; notifyStock: jest.Mock };
  let events: { emit: jest.Mock };
  let payments: { markTicketPaid: jest.Mock };
  let vouchers: { validateForPurchase: jest.Mock };

  const CONFIG: Record<string, unknown> = {
    nimRegex: new RegExp('^2406012\\d{3,4}$'),
    ticketPrice: '100000',
    maxTickets: 2,
    paymentExpiryMinutes: 360,
    'belibayar.channels': ['va_bca'],
    'doku.channels': ['VIRTUAL_ACCOUNT_BCA'],
  };

  const validDto = {
    nama: 'Budi',
    nim: '2406012123',
    nomorHp: '08123456789',
    email: 'budi@mail.id',
  };

  beforeEach(async () => {
    let createdRow: Record<string, unknown> | null = null;
    const updateTiket = jest.fn().mockImplementation(({ where, data }) => {
      createdRow = { ...createdRow, id: where.id, ...data };
      return Promise.resolve(createdRow);
    });
    tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      tiket: {
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn().mockImplementation(({ data }) => {
          createdRow = { id: 7, publicToken: 'a'.repeat(32), ...data };
          return Promise.resolve(createdRow);
        }),
        update: updateTiket,
      },
    };
    prisma = {
      $transaction: jest.fn((fn: (t: unknown) => Promise<unknown>) => fn(tx)),
      tiket: { findUnique: jest.fn(), update: updateTiket },
      hargaKhusus: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    doku = {
      createTransaction: jest.fn().mockResolvedValue({
        reference: 'TRX123',
        merchantRef: 'TKT-7',
        checkoutUrl: 'https://doku.test/TKT-7',
        amount: 100000,
        expiredAt: new Date(),
      }),
      createQrisTransaction: jest.fn().mockResolvedValue({
        reference: 'TRX123',
        merchantRef: 'TKT-7',
        checkoutUrl: '',
        qrContent: '00020101021226610014COM.BELIBAYARMOCK',
        qrUrl: 'https://link.belibayar.id/v1/qris/TRX123.png',
        amount: 100000,
        expiredAt: new Date(),
      }),
      getTransactionDetail: jest.fn(),
      getChargeTransactionDetail: jest.fn(),
    };
    discord = { logInfo: jest.fn(), logWarn: jest.fn(), notifyStock: jest.fn() };
    events = { emit: jest.fn() };
    payments = { markTicketPaid: jest.fn().mockResolvedValue({ processed: true }) };
    vouchers = { validateForPurchase: jest.fn() };

    const moduleRef = await Test.createTestingModule({
      providers: [
        OrdersService,
        PricingService,
        { provide: PrismaService, useValue: prisma },
        { provide: ConfigService, useValue: { get: (k: string) => CONFIG[k] } },
        { provide: 'BelibayarClient', useValue: doku },
        { provide: 'DokuClient', useValue: doku },
        { provide: DiscordService, useValue: discord },
        { provide: EventEmitter2, useValue: events },
        { provide: PaymentsService, useValue: payments },
        {
          provide: TurnstileService,
          useValue: { enabled: false, verifyOrThrow: jest.fn().mockResolvedValue(undefined) },
        },
        { provide: VouchersService, useValue: vouchers },
      ],
    }).compile();
    service = moduleRef.get(OrdersService);
  });

  it('NIM bukan 10–20 digit angka → 422 NIM_TIDAK_VALID', async () => {
    await expect(service.create({ ...validDto, nim: '2306012ab1' })).rejects.toMatchObject({
      response: { code: 'NIM_TIDAK_VALID' },
    });
    await expect(service.create({ ...validDto, nim: '123456789' })).rejects.toMatchObject({
      response: { code: 'NIM_TIDAK_VALID' },
    });
    await expect(
      service.create({ ...validDto, nim: '123456789012345678901' }),
    ).rejects.toMatchObject({ response: { code: 'NIM_TIDAK_VALID' } });
  });

  it('NIM format benar tapi panjang salah → 422', async () => {
    await expect(service.create({ ...validDto, nim: '240601212' })).rejects.toMatchObject({
      response: { code: 'NIM_TIDAK_VALID' },
    });
  });

  it('NIM sudah punya tiket aktif → 409 NIM_SUDAH_TERDAFTAR (BR-03)', async () => {
    tx.tiket.count.mockResolvedValueOnce(1); // activeCount nim
    await expect(service.create(validDto)).rejects.toMatchObject({
      response: { code: 'NIM_SUDAH_TERDAFTAR' },
    });
  });

  it('kuota habis → 409 KUOTA_HABIS (BR-04)', async () => {
    tx.tiket.count
      .mockResolvedValueOnce(0) // activeCount nim
      .mockResolvedValueOnce(2); // used >= maxTickets
    await expect(service.create(validDto)).rejects.toMatchObject({
      response: { code: 'KUOTA_HABIS' },
    });
  });

  it('nomor HP format salah → 422', async () => {
    await expect(service.create({ ...validDto, nomorHp: '12345' })).rejects.toMatchObject({
      response: { code: 'NOMOR_HP_TIDAK_VALID' },
    });
  });

  it('order sukses → tiket UNPAID, angkatan 2024, QRIS tersimpan, event + log Discord', async () => {
    const result = await service.create(validDto);
    expect(result.tiket.statusPembayaran).toBe(TICKET_PAYMENT_STATUS.UNPAID);
    expect(result.tiket.angkatan).toBe(2024);
    expect(result.tiket.dokuInvoiceId).toBe('TRX123');
    expect(result.tiket.qrContent).toBe('00020101021226610014COM.BELIBAYARMOCK');
    expect(doku.createQrisTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ merchantRef: 'TKT-7', amount: 100000, method: 'qris' }),
    );
    // instruksiBayar mengirim qrString EMV untuk digambar frontend jadi QRIS asli
    expect(result.instruksiBayar.qrString).toBe('00020101021226610014COM.BELIBAYARMOCK');
    expect(result.instruksiBayar.qrUrl).toBe('https://link.belibayar.id/v1/qris/TRX123.png');
    expect(events.emit).toHaveBeenCalledWith('order.created', { tiketId: 7 });
    expect(discord.logInfo).toHaveBeenCalledWith('ORDER_DIBUAT', expect.objectContaining({ ref: 'TKT-7' }));
  });

  it('Belibayar gagal → tiket FAILED + logWarn, lalu 502 BELIBAYAR_GAGAL', async () => {
    doku.createQrisTransaction.mockRejectedValue(new Error('network down'));
    await expect(service.create(validDto)).rejects.toMatchObject({ response: { code: 'BELIBAYAR_GAGAL' } });
    expect(prisma.tiket.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ statusPembayaran: 'FAILED' }) }),
    );
    expect(discord.logWarn).toHaveBeenCalled();
  });

  it('Belibayar menolak → alert Discord memuat status + pesan, tanpa cuplikan jawaban', async () => {
    doku.createQrisTransaction.mockRejectedValue(
      new BelibayarError('Request body tidak valid', 422, undefined, '{"messages":["secret detail"]}'),
    );
    await expect(service.create(validDto)).rejects.toMatchObject({ response: { code: 'BELIBAYAR_GAGAL' } });
    const alert = String(discord.logWarn.mock.calls[0][0]);
    expect(alert).toContain('HTTP 422: Request body tidak valid');
    expect(alert).not.toContain('secret detail');
  });

  it('Belibayar tak terjangkau → alert Discord memuat kode jaringan', async () => {
    doku.createQrisTransaction.mockRejectedValue(
      new BelibayarError('fetch failed (ECONNRESET)', undefined, 'ECONNRESET'),
    );
    await expect(service.create(validDto)).rejects.toMatchObject({ response: { code: 'BELIBAYAR_GAGAL' } });
    expect(String(discord.logWarn.mock.calls[0][0])).toContain('jaringan ECONNRESET');
  });

  it('normalisasi nomorHp ber-spasi/strip, nim spasi, & kodeVoucher kosong', async () => {
    const result = await service.create({
      ...validDto,
      nim: ' 2406012123 ',
      nomorHp: '+62 812-3456-7890',
      kodeVoucher: '   ',
    });
    expect(result.tiket.nim).toBe('2406012123');
    expect(result.tiket.nomorHp).toBe('+6281234567890');
    expect(vouchers.validateForPurchase).not.toHaveBeenCalled();
  });

  it('collision kode_tiket (P2002) → retry DB tanpa memverifikasi ulang Turnstile', async () => {
    const verify = jest.fn().mockResolvedValue(undefined);
    const mod = await Test.createTestingModule({
      providers: [
        OrdersService,
        PricingService,
        { provide: PrismaService, useValue: prisma },
        { provide: ConfigService, useValue: { get: (k: string) => CONFIG[k] } },
        { provide: 'BelibayarClient', useValue: doku },
        { provide: 'DokuClient', useValue: doku },
        { provide: DiscordService, useValue: discord },
        { provide: EventEmitter2, useValue: events },
        { provide: PaymentsService, useValue: payments },
        { provide: VouchersService, useValue: vouchers },
        { provide: TurnstileService, useValue: { enabled: true, verifyOrThrow: verify } },
      ],
    }).compile();
    const svc = mod.get(OrdersService);
    tx.tiket.create
      .mockRejectedValueOnce({ code: 'P2002', meta: { target: ['kode_tiket'] } })
      .mockImplementationOnce(({ data }: { data: Record<string, unknown> }) => {
        const row = { id: 8, publicToken: 'b'.repeat(32), ...data };
        prisma.tiket.update.mockResolvedValueOnce(row);
        return Promise.resolve(row);
      });
    await svc.create({ ...validDto, captchaToken: 'tok-once' }, { captchaToken: 'tok-once', ip: '1.2.3.4' });
    expect(verify).toHaveBeenCalledTimes(1);
    expect(tx.tiket.create).toHaveBeenCalledTimes(2);
  });

  it('findByMerchantRef: ref tidak valid → 404', async () => {
    await expect(service.findByMerchantRef('XXX-1')).rejects.toThrow(HttpException);
  });

  it('findByPublicToken: format salah / token tak dikenal → 404', async () => {
    await expect(service.findByPublicToken('terlalu-pendek')).rejects.toThrow(HttpException);
    await expect(service.findByPublicToken('b'.repeat(32))).rejects.toThrow(HttpException);
  });

  it('captcha aktif & token kosong → 403 CAPTCHA_DIBUTUHKAN sebelum apa pun', async () => {
    const verify = jest.fn().mockRejectedValue(
      new HttpException({ statusCode: 403, code: 'CAPTCHA_DIBUTUHKAN', message: 'x' }, 403),
    );
    const mod = await Test.createTestingModule({
      providers: [
        OrdersService,
        PricingService,
        { provide: PrismaService, useValue: prisma },
        { provide: ConfigService, useValue: { get: (k: string) => CONFIG[k] } },
        { provide: 'BelibayarClient', useValue: doku },
        { provide: 'DokuClient', useValue: doku },
        { provide: DiscordService, useValue: discord },
        { provide: EventEmitter2, useValue: events },
        { provide: PaymentsService, useValue: payments },
        { provide: VouchersService, useValue: vouchers },
        { provide: TurnstileService, useValue: { enabled: true, verifyOrThrow: verify } },
      ],
    }).compile();
    const svc = mod.get(OrdersService);
    await expect(svc.create(validDto)).rejects.toMatchObject({
      response: { code: 'CAPTCHA_DIBUTUHKAN' },
    });
    expect(verify).toHaveBeenCalledWith(undefined, undefined);
    expect(tx.tiket.create).not.toHaveBeenCalled();
  });

  it('captcha token diteruskan ke TurnstileService dari dto.captchaToken', async () => {
    const verify = jest.fn().mockResolvedValue(undefined);
    const mod = await Test.createTestingModule({
      providers: [
        OrdersService,
        PricingService,
        { provide: PrismaService, useValue: prisma },
        { provide: ConfigService, useValue: { get: (k: string) => CONFIG[k] } },
        { provide: 'BelibayarClient', useValue: doku },
        { provide: 'DokuClient', useValue: doku },
        { provide: DiscordService, useValue: discord },
        { provide: EventEmitter2, useValue: events },
        { provide: PaymentsService, useValue: payments },
        { provide: VouchersService, useValue: vouchers },
        { provide: TurnstileService, useValue: { enabled: true, verifyOrThrow: verify } },
      ],
    }).compile();
    const svc = mod.get(OrdersService);
    await svc.create({ ...validDto, captchaToken: 'tok-abc' }, { captchaToken: 'tok-abc', ip: '1.2.3.4' });
    expect(verify).toHaveBeenCalledWith('tok-abc', '1.2.3.4');
  });

  // ── T8: pemakaian voucher ────────────────────────────────────────────────

  it('voucher TIDAK ADA → 422 sebelum transaksi', async () => {
    vouchers.validateForPurchase.mockRejectedValue(
      new HttpException(
        { statusCode: 422, code: 'VOUCHER_TIDAK_ADA' },
        422,
      ),
    );
    await expect(service.create({ ...validDto, kodeVoucher: 'IGATE-XXXX-XXXX' })).rejects.toMatchObject({
      response: { code: 'VOUCHER_TIDAK_ADA' },
    });
  });

  it('voucher 50k / tiket 100k → diskon 50k, bayar 50k, invoice DOKU senilai 50k', async () => {
    vouchers.validateForPurchase.mockResolvedValue({
      voucher: { id: 1, kodeVoucher: 'IGATE-ABCD-2345', nilaiVoucher: '50000', status: 'AKTIF' },
      diskon: '50000',
    });
    const result = await service.create({ ...validDto, kodeVoucher: 'IGATE-ABCD-2345' });
    expect(result.tiket.diskon).toBe('50000.00');
    expect(result.tiket.totalBayar).toBe('50000.00');
    expect(result.tiket.kodeVoucher).toBe('IGATE-ABCD-2345');
    expect(doku.createQrisTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 50000 }),
    );
    expect(payments.markTicketPaid).not.toHaveBeenCalled();
  });

  it('voucher full-cover 100k → tanpa createTransaction, langsung markTicketPaid VOCHER (BR-08)', async () => {
    vouchers.validateForPurchase.mockResolvedValue({
      voucher: { id: 1, kodeVoucher: 'IGATE-FULL-2345', nilaiVoucher: '100000', status: 'AKTIF' },
      diskon: '100000',
    });
    const created = {
      id: 7, nama: 'Budi', nim: '2406012123', nomorHp: '08123456789', email: 'budi@mail.id',
      totalBayar: '0.00', statusPembayaran: 'PAID', statusTiket: 'PENDING', kodeVoucher: 'IGATE-FULL-2345',
    };
    prisma.tiket.findUnique.mockResolvedValue(created);
    const result = await service.create({ ...validDto, kodeVoucher: 'IGATE-FULL-2345' });
    expect(result.tiket.totalBayar).toBe('0.00');
    expect(doku.createQrisTransaction).not.toHaveBeenCalled();
    expect(payments.markTicketPaid).toHaveBeenCalledWith(
      7,
      'VOUCHER',
      null,
      expect.stringContaining('IGATE-FULL-2345'),
    );
    expect(result.tiket.statusPembayaran).toBe('PAID');
  });

  it('voucher 150k / tiket 100k → bayar 0, sisa hangus (BR-08)', async () => {
    vouchers.validateForPurchase.mockResolvedValue({
      voucher: { id: 1, kodeVoucher: 'IGATE-BIGG-2345', nilaiVoucher: '150000', status: 'AKTIF' },
      diskon: '150000',
    });
    const created = {
      id: 7, nama: 'Budi', nim: '2406012123', nomorHp: '08123456789', email: 'budi@mail.id',
      totalBayar: '0.00', diskon: '100000.00', statusPembayaran: 'PAID', statusTiket: 'PENDING',
    };
    prisma.tiket.findUnique.mockResolvedValue(created);
    const result = await service.create({ ...validDto, kodeVoucher: 'IGATE-BIGG-2345' });
    expect(result.tiket.diskon).toBe('100000.00'); // hangus melebihi harga
    expect(result.tiket.totalBayar).toBe('0.00');
    expect(payments.markTicketPaid).toHaveBeenCalled();
  });

  it('voucher sudah dipakai order lain → 422 VOUCHER_TERPAKAI', async () => {
    vouchers.validateForPurchase.mockResolvedValue({
      voucher: { id: 1, kodeVoucher: 'IGATE-USE2-2345', nilaiVoucher: '50000', status: 'AKTIF' },
      diskon: '50000',
    });
    tx.tiket.count = jest
      .fn()
      .mockResolvedValueOnce(0) // activeCount nim
      .mockResolvedValueOnce(0) // kuota
      .mockResolvedValueOnce(1); // reserved — tiket lain pegang voucher
    await expect(service.create({ ...validDto, kodeVoucher: 'IGATE-USE2-2345' })).rejects.toMatchObject({
      response: { code: 'VOUCHER_TERPAKAI' },
    });
  });

  // ── Harga khusus per NIM (mis. IF23 = 30.000) ─────────────────────────────

  it('NIM terdaftar harga khusus IF23 → hargaTiket 30.000, kategoriHarga IF23, invoice 30.000', async () => {
    prisma.hargaKhusus.findUnique.mockResolvedValue({ harga: new Prisma.Decimal('30000.00'), label: 'IF23' });
    const result = await service.create(validDto);
    expect(prisma.hargaKhusus.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { nim: '2406012123' } }),
    );
    expect(tx.tiket.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ hargaTiket: '30000', kategoriHarga: 'IF23', totalBayar: '30000' }),
      }),
    );
    expect(doku.createQrisTransaction).toHaveBeenCalledWith(expect.objectContaining({ amount: 30000 }));
    expect(result.tiket.kategoriHarga).toBe('IF23');
  });

  it('NIM tidak terdaftar → harga normal TICKET_PRICE, kategoriHarga null', async () => {
    await service.create(validDto);
    expect(tx.tiket.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ hargaTiket: '100000', kategoriHarga: null }),
      }),
    );
    expect(doku.createQrisTransaction).toHaveBeenCalledWith(expect.objectContaining({ amount: 100000 }));
  });

  it('harga khusus 30.000 + voucher 20.000 → bayar 10.000 (voucher tetap boleh)', async () => {
    prisma.hargaKhusus.findUnique.mockResolvedValue({ harga: new Prisma.Decimal('30000.00'), label: 'IF23' });
    vouchers.validateForPurchase.mockResolvedValue({
      voucher: { id: 1, kodeVoucher: 'IGATE-IF23-2345', nilaiVoucher: '20000', status: 'AKTIF' },
      diskon: '20000',
    });
    const result = await service.create({ ...validDto, kodeVoucher: 'IGATE-IF23-2345' });
    expect(result.tiket.diskon).toBe('20000.00');
    expect(result.tiket.totalBayar).toBe('10000.00');
    expect(doku.createQrisTransaction).toHaveBeenCalledWith(expect.objectContaining({ amount: 10000 }));
  });

  it('harga khusus 30.000 + voucher 50.000 → bayar 0, langsung lunas via voucher', async () => {
    prisma.hargaKhusus.findUnique.mockResolvedValue({ harga: new Prisma.Decimal('30000.00'), label: 'IF23' });
    vouchers.validateForPurchase.mockResolvedValue({
      voucher: { id: 1, kodeVoucher: 'IGATE-IF23-FULL', nilaiVoucher: '50000', status: 'AKTIF' },
      diskon: '50000',
    });
    prisma.tiket.findUnique.mockResolvedValue({
      id: 7, nama: 'Budi', nim: '2406012123', nomorHp: '08123456789', email: 'budi@mail.id',
      totalBayar: '0.00', diskon: '30000.00', statusPembayaran: 'PAID', statusTiket: 'PENDING',
    });
    await service.create({ ...validDto, kodeVoucher: 'IGATE-IF23-FULL' });
    expect(tx.tiket.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ diskon: '30000.00', totalBayar: '0.00' }) }),
    );
    expect(doku.createQrisTransaction).not.toHaveBeenCalled();
    expect(payments.markTicketPaid).toHaveBeenCalledWith(7, 'VOUCHER', null, expect.any(String));
  });
});
