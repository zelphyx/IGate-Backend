import { INVITATION_STATUS } from '../common/constants';
import { InvitationsService } from './invitations.service';

const makeUndangan = (over: Record<string, unknown> = {}) => ({
  id: 1,
  nama: 'Dr. Budi',
  instansi: 'Universitas Diponegoro',
  keterangan: 'VIP',
  kodeTiket: 'UND-ABC234',
  qrToken: 'c'.repeat(64),
  statusTiket: INVITATION_STATUS.ISSUED,
  dibuatOleh: 2,
  checkedInAt: null,
  checkedInBy: null,
  createdAt: new Date('2026-12-12T09:00:00Z'),
  ...over,
});

describe('InvitationsService', () => {
  /* eslint-disable @typescript-eslint/no-explicit-any */
  let prisma: any;
  let qr: { toPngBuffer: jest.Mock; toDataUrl: jest.Mock };
  let pdf: { buildInvitationPdf: jest.Mock };
  let discord: { logInfo: jest.Mock };
  let service: InvitationsService;

  beforeEach(() => {
    prisma = {
      tiketUndangan: {
        create: jest.fn().mockImplementation(({ data }) =>
          Promise.resolve({ id: 1, createdAt: new Date(), checkedInAt: null, checkedInBy: null, ...data }),
        ),
        findUnique: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        update: jest.fn(),
      },
      $transaction: jest.fn(() => Promise.resolve([[], 0])),
    };
    qr = {
      toPngBuffer: jest.fn().mockResolvedValue(Buffer.from('PNG_BYTES')),
      toDataUrl: jest.fn().mockResolvedValue('data:image/png;base64,AAA'),
    };
    pdf = {
      buildInvitationPdf: jest.fn().mockResolvedValue(Buffer.from('PDF_BYTES')),
    };
    discord = { logInfo: jest.fn() };
    service = new InvitationsService(prisma, qr as any, pdf as any, discord as any);
  });

  it('create → langsung ISSUED, qrToken 64 hex, kode UND-, dan qrDataUrl', async () => {
    const result = await service.create(
      { nama: 'Dr. Budi', instansi: 'UNDIP', keterangan: 'VIP' },
      { adminId: 2, email: 'admin@igate.id' },
    );
    expect(result.statusTiket).toBe(INVITATION_STATUS.ISSUED);
    expect(result.kodeTiket).toMatch(/^UND-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/);
    expect(result.qrToken).toMatch(/^[a-f0-9]{64}$/);
    expect(result.qrDataUrl).toBe('data:image/png;base64,AAA');
    expect(discord.logInfo).toHaveBeenCalledWith('UNDANGAN_DIBUAT', expect.any(Object));
  });

  it('create retry saat collision kode_tiket (P2002)', async () => {
    prisma.tiketUndangan.create
      .mockRejectedValueOnce({ code: 'P2002', meta: { target: ['kode_tiket'] } })
      .mockResolvedValueOnce(makeUndangan());
    const result = await service.create({ nama: 'Tamu 1' }, { adminId: 2, email: 'admin@igate.id' });
    expect(prisma.tiketUndangan.create).toHaveBeenCalledTimes(2);
    expect(result.id).toBe(1);
  });

  it('createBulk → generate banyak undangan sekaligus', async () => {
    const res = await service.createBulk(
      [{ nama: 'Tamu 1' }, { nama: 'Tamu 2', instansi: 'Sponsor A' }],
      { adminId: 2, email: 'admin@igate.id' },
    );
    expect(res.count).toBe(2);
    expect(res.data).toHaveLength(2);
    expect(res.data[0].qrDataUrl).toBe('data:image/png;base64,AAA');
    expect(discord.logInfo).toHaveBeenCalledWith('UNDANGAN_BULK_DIBUAT', expect.objectContaining({ jumlah: 2 }));
  });

  it('getTicketPdf → mengembalikan buffer PDF dengan filename kodeTiket.pdf', async () => {
    prisma.tiketUndangan.findUnique.mockResolvedValue(makeUndangan());
    const res = await service.getTicketPdf(1);
    expect(res.filename).toBe('UND-ABC234.pdf');
    expect(res.buffer.toString()).toBe('PDF_BYTES');
    expect(pdf.buildInvitationPdf).toHaveBeenCalled();
  });

  it('getTicketPdf / getQrPng menolak tiket yang sudah REVOKED → 409', async () => {
    prisma.tiketUndangan.findUnique.mockResolvedValue(
      makeUndangan({ statusTiket: INVITATION_STATUS.REVOKED }),
    );
    await expect(service.getTicketPdf(1)).rejects.toMatchObject({
      response: { code: 'UNDANGAN_DIBATALKAN' },
    });
    await expect(service.getQrPng(1)).rejects.toMatchObject({
      response: { code: 'UNDANGAN_DIBATALKAN' },
    });
  });

  it('revoke → ISSUED menjadi REVOKED, menolak jika sudah CHECKED_IN', async () => {
    prisma.tiketUndangan.findUnique.mockResolvedValueOnce(makeUndangan());
    prisma.tiketUndangan.update.mockResolvedValueOnce(
      makeUndangan({ statusTiket: INVITATION_STATUS.REVOKED }),
    );
    const revoked = await service.revoke(1, { adminId: 2, email: 'admin@igate.id' });
    expect(revoked.statusTiket).toBe(INVITATION_STATUS.REVOKED);

    prisma.tiketUndangan.findUnique.mockResolvedValueOnce(
      makeUndangan({ statusTiket: INVITATION_STATUS.CHECKED_IN }),
    );
    await expect(
      service.revoke(1, { adminId: 2, email: 'admin@igate.id' }),
    ).rejects.toMatchObject({ response: { code: 'SUDAH_CHECKIN' } });
  });
});
