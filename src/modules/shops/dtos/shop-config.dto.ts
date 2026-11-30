import { Platform } from '../../../common/enums/platform.enum';

/** Identity of a manual or brand TikTok channel; backend channels expose only `platform` and `name`. */
export class ShopConfigDto {
  platform: Platform;
  username?: string;
  name?: string;
  user_id?: number;
  shop_id?: number;
}
