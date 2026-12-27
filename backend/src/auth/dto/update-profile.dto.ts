import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

/** The signed-in person's own details. Email is not changed here: it would need re-confirming. */
export class UpdateProfileDto {
  @ApiPropertyOptional({ example: 'Ada Okafor' })
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(120)
  fullName?: string;

  @ApiPropertyOptional({ example: '+2348012345678', description: 'Send an empty string to clear it' })
  @IsOptional() @IsString() @MaxLength(32)
  phone?: string;
}
