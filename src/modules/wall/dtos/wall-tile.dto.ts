import { ApiProperty } from '@nestjs/swagger';

import { AudioState } from '../../../common/enums/audio-state.enum';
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
  /** `audio.state` of the channel's row; null when it is not measured. */
  @ApiProperty({ enum: AudioState, enumName: 'AudioState', nullable: true })
  audio_state: AudioState | null;
  /** `audio.mean_db` of the channel's row: the level the silent verdict uses; null when it is not measured. */
  audio_mean_db: number | null;
}
