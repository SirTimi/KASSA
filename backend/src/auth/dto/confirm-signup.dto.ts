import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsString, Matches, MaxLength, MinLength } from 'class-validator';

/** Finishes a sign-up that is waiting for its email code. */
export class ConfirmSignupDto {
  @ApiProperty({ example: 'owner@example.com' })
  @IsEmail() @MaxLength(254)
  email!: string;

  @ApiProperty({ writeOnly: true, description: 'The password chosen at sign-up' })
  @IsString() @MinLength(1) @MaxLength(128)
  password!: string;

  @ApiProperty({ example: '123456' })
  @IsString() @Matches(/^\d{6}$/)
  code!: string;
}
