import { Controller, Get, Param } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { SHOPS_ROUTE } from '../../../common/constants/app.constants';
import { ErrorCode } from '../../../common/constants/error-codes.constants';
import { ApiDomainErrors } from '../../../common/decorators/api-domain-errors.decorator';
import { ShopDetailDto } from '../dtos/shop-detail.dto';
import { ShopListResponseDto } from '../dtos/shop-list-response.dto';
import { ShopsService } from '../services/shops.service';

@ApiTags('shops')
@Controller(SHOPS_ROUTE)
export class ShopsController {
  constructor(private readonly shopsService: ShopsService) {}

  @Get()
  list(): Promise<ShopListResponseDto> {
    return this.shopsService.list();
  }

  @Get(':key')
  @ApiDomainErrors(ErrorCode.SHOP_NOT_FOUND)
  get(@Param('key') key: string): Promise<ShopDetailDto> {
    return this.shopsService.get(key);
  }
}
