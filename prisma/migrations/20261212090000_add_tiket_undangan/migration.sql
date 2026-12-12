-- CreateTable
CREATE TABLE `tiket_undangan` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `nama` VARCHAR(100) NOT NULL,
    `instansi` VARCHAR(150) NULL,
    `keterangan` VARCHAR(255) NULL,
    `kode_tiket` VARCHAR(20) NOT NULL,
    `qr_token` VARCHAR(100) NOT NULL,
    `status_tiket` VARCHAR(20) NOT NULL,
    `dibuat_oleh` INTEGER NULL,
    `checked_in_at` DATETIME(3) NULL,
    `checked_in_by` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `tiket_undangan_kode_tiket_key`(`kode_tiket`),
    UNIQUE INDEX `tiket_undangan_qr_token_key`(`qr_token`),
    INDEX `tiket_undangan_status_tiket_idx`(`status_tiket`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `tiket_undangan` ADD CONSTRAINT `tiket_undangan_dibuat_oleh_fkey` FOREIGN KEY (`dibuat_oleh`) REFERENCES `admin`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `tiket_undangan` ADD CONSTRAINT `tiket_undangan_checked_in_by_fkey` FOREIGN KEY (`checked_in_by`) REFERENCES `admin`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
