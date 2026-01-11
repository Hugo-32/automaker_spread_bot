// src/dto/update-user.dto.ts
import { PartialType } from '@nestjs/mapped-types';
import { CreateUserDto } from './create-user.dto';
import { IsOptional, IsNumber, Min, Max, IsBoolean, IsString, IsIn } from 'class-validator';

export class UpdateUserDto extends PartialType(CreateUserDto) {
  @IsOptional()
  @IsString()
  tg_id?: string;

  @IsOptional()
  @IsString()
  webkey?: string;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsString()
  proxy?: string;

  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(100)
  leverage?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  min_spread?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  max_spread?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  value_in_position?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  mcap?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  liquidity?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  vol_5m?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  vol_1h?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  vol_24h?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  take_profit?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  stop_loss?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(2)
  position_direction?: number; // 0, 1 или 2

  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(10)
  max_count_positions?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  max_diff?: number;

  @IsOptional() 
  @IsBoolean()
  fill_margin?: boolean; 

    @IsOptional() 
  @IsBoolean()
  whitelist_enabled?:boolean;

  @IsOptional()
  @IsNumber()
  @IsIn([1, 3]) 
  type_open_position?: number;
}