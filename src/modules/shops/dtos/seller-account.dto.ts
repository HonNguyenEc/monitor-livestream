export class SellerAccountDto {
  user_id: number;
  shop_id: number | null;
  /** Seller Center username. */
  username: string;
  /** The Seller Center username, else the user id as text. */
  name: string;
}
