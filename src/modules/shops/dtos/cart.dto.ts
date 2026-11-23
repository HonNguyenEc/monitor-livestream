import { ApiProperty } from '@nestjs/swagger';

import { CartState } from '../../../common/enums/cart-state.enum';

export class CartDto {
  @ApiProperty({ enum: CartState, enumName: 'CartState' })
  state: CartState;
  /** Products in the cart at the last good poll. */
  count: number;
  pinned_item_id: string | null;
  pinned_item_name: string | null;
  /** In the scheduled item set, not in the cart; meaningful only when `compared` is true, else empty. */
  missing_item_ids: string[];
  /** In the cart, not in the scheduled item set; meaningful only when `compared` is true, else empty. */
  extra_item_ids: string[];
  /** False when the backend had no complete item set to compare with. */
  compared: boolean;
  /** Time of the last good poll. */
  checked_at: string;
}
