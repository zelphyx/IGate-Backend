import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { INVITATION_STATUS } from '../../common/constants';

export class CreateInvitationDto {
  @ApiProperty({ example: 'Dr. Budi Santoso', description: 'Nama tamu undangan' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Nama tamu undangan wajib diisi.' })
  @MaxLength(100)
  nama!: string;

  @ApiPropertyOptional({ example: 'Dosen Informatika UNDIP', description: 'Instansi/asal tamu (opsional)' })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() || undefined : value))
  @IsString()
  @MaxLength(150)
  instansi?: string;

  @ApiPropertyOptional({ example: 'VIP / Pembicara', description: 'Keterangan tambahan (opsional)' })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() || undefined : value))
  @IsString()
  @MaxLength(255)
  keterangan?: string;
}

export class CreateBulkInvitationsDto {
  @ApiProperty({
    type: [CreateInvitationDto],
    description: 'Daftar tamu undangan yang akan digenerate sekaligus (1–100 tamu)',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CreateInvitationDto)
  items!: CreateInvitationDto[];
}

export class ListInvitationsQuery {
  @ApiPropertyOptional({ enum: Object.values(INVITATION_STATUS) })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() || undefined : value))
  @IsIn(Object.values(INVITATION_STATUS))
  status?: string;

  @ApiPropertyOptional({ description: 'Cari berdasarkan nama, instansi, keterangan, atau kode tiket' })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() || undefined : value))
  @IsString()
  q?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ default: 20, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number = 20;
}
