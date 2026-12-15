-- AlterTable
ALTER TABLE `tiket` ADD COLUMN `kategori_harga` VARCHAR(30) NULL;

-- CreateTable
CREATE TABLE `harga_khusus` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `nim` VARCHAR(30) NOT NULL,
    `nama` VARCHAR(100) NOT NULL,
    `harga` DECIMAL(12, 2) NOT NULL,
    `label` VARCHAR(30) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `harga_khusus_nim_key`(`nim`),
    INDEX `harga_khusus_label_idx`(`label`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
