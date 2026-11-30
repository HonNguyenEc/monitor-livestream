import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

import { SELLER_COOKIE_MAX_LENGTH } from '../constants/seller-cookie.constants';

export class SellerAccountRequestDto {
  /** Raw `cookie` header of a banhang.shopee.vn request, or just `SPC_SC_SESSION=<value>`. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(SELLER_COOKIE_MAX_LENGTH)
  cookie: string;
}
