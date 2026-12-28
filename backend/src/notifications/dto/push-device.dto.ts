import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsString, IsUUID, Matches, MaxLength } from 'class-validator';

const expoToken = /^Expo(?:nent)?PushToken\[[A-Za-z0-9_-]{10,200}\]$/;

export class RegisterPushDeviceDto {
  @ApiProperty({ example: 'ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]' })
  @IsString() @MaxLength(220) @Matches(expoToken)
  token!: string;

  @ApiProperty({ enum: ['ios', 'android'] })
  @IsIn(['ios', 'android'])
  platform!: 'ios' | 'android';

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  businessId!: string;
}

export class RemovePushDeviceDto {
  @ApiProperty()
  @IsString() @MaxLength(220) @Matches(expoToken)
  token!: string;
}
