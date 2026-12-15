/**
 * Import daftar NIM berharga khusus dari CSV `NIM,NAMA` (tanpa header).
 * Jalankan: npm run seed:harga-khusus -- <file.csv> <harga> <label>
 * Contoh : npm run seed:harga-khusus -- storage/sheet_if23.csv 30000 IF23
 *
 * Idempotent: NIM yang sudah ada di-update (harga/label/nama), bukan diduplikasi.
 * File CSV berisi data pribadi — simpan di storage/ (di-ignore git), jangan di-commit.
 */
import { PrismaClient } from '@prisma/client';
import * as fs from 'fs';

async function main(): Promise<void> {
  const [file, hargaArg, labelArg] = process.argv.slice(2);
  if (!file || !hargaArg || !labelArg) {
    throw new Error('Pemakaian: npm run seed:harga-khusus -- <file.csv> <harga> <label>');
  }
  if (!/^\d+$/.test(hargaArg)) throw new Error('Harga harus angka bulat rupiah, mis. 30000.');
  const label = labelArg.trim().toUpperCase();
  if (!/^[A-Z0-9_-]{1,30}$/.test(label)) throw new Error('Label hanya huruf/angka/_/-, maks 30 karakter.');

  const rows: { nim: string; nama: string }[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  lines.forEach((raw, i) => {
    const line = raw.replace(/\r/g, '').trim();
    if (!line) return;
    const idx = line.indexOf(',');
    const nim = (idx === -1 ? line : line.slice(0, idx)).trim();
    const nama = (idx === -1 ? '' : line.slice(idx + 1)).trim().replace(/^"|"$/g, '').slice(0, 100);
    if (!/^\d{10,20}$/.test(nim)) {
      invalid.push(`baris ${i + 1}: "${line}"`);
      return;
    }
    if (seen.has(nim)) return;
    seen.add(nim);
    rows.push({ nim, nama: nama || '-' });
  });

  if (invalid.length > 0) {
    throw new Error(`Ada ${invalid.length} baris tidak valid (NIM bukan 10–20 digit):\n${invalid.slice(0, 10).join('\n')}`);
  }

  const prisma = new PrismaClient();
  try {
    await prisma.$transaction(
      rows.map((r) =>
        prisma.hargaKhusus.upsert({
          where: { nim: r.nim },
          update: { nama: r.nama, harga: hargaArg, label },
          create: { nim: r.nim, nama: r.nama, harga: hargaArg, label },
        }),
      ),
    );
    const total = await prisma.hargaKhusus.count({ where: { label } });
    console.log(`Selesai: ${rows.length} NIM diproses → label ${label} @ Rp${hargaArg}. Total label ${label} di DB: ${total}.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err.message ?? err);
  process.exit(1);
});
