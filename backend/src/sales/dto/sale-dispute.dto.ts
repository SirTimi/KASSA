import { IsIn, IsNotEmpty, IsString, MaxLength } from 'class-validator';

export const DISPUTE_REASONS = ['Incorrect amount', 'Duplicate transaction', 'Payment not received', 'Wrong customer charged', 'Other'] as const;
export class SaleDisputeDto {
  @IsIn(DISPUTE_REASONS)
  reason!: typeof DISPUTE_REASONS[number];

  @IsString()
  @IsNotEmpty()
  @MaxLength(700)
  description!: string;
}
