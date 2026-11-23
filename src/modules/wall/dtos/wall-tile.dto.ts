import { ApiProperty } from '@nestjs/swagger';

import { CartState } from '../../../common/enums/cart-state.enum';
import { LayoutTileDto } from '../../layout';

export class WallTileDto extends LayoutTileDto {
  /** Signed HTTP-FLV URL of a live shop; it expires, so refresh it when playback fails. */
  url: string | null;
  /** `cart.state` of the channel's row; null when its cart is not checked. */
  @ApiProperty({ enum: CartState, enumName: 'CartState', nullable: true })
  cart_state: CartState | null;
  /** `cart.pinned_item_name` of the channel's row. */
  pinned_item_name: string | null;
}
