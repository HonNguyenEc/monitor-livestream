import { ErrorCode } from '../../../common/constants/error-codes.constants';
import { DomainException } from '../../../common/exceptions/domain.exception';
import { CookieRepository } from '../repositories/cookie.repository';
import { ShopCookieService } from './shop-cookie.service';

describe('ShopCookieService', () => {
  const load = jest.fn();
  const save = jest.fn();
  const service = new ShopCookieService({ load, save } as unknown as CookieRepository);
  const unreadable = (): DomainException =>
    new DomainException(ErrorCode.COOKIES_FILE_UNREADABLE, 'x');

  beforeEach(() => {
    load.mockReset();
    save.mockReset();
  });

  it('peek reads an unreadable file as empty but lets other errors through', async () => {
    load.mockRejectedValueOnce(unreadable());
    expect(await service.peek()).toEqual({});

    load.mockRejectedValueOnce(new Error('bug'));
    await expect(service.peek()).rejects.toThrow('bug');
  });

  it('remember refuses to write when the file cannot be read', async () => {
    load.mockRejectedValue(unreadable());

    await expect(service.remember('c', 1)).rejects.toThrow(DomainException);
    expect(save).not.toHaveBeenCalled();
  });

  it('remember replaces the cookie of that user id and keeps the others', async () => {
    load.mockResolvedValue({ '1': 'old', '2': 'other' });

    await service.remember('new', 1);

    expect(save).toHaveBeenCalledWith({ '1': 'new', '2': 'other' });
  });

  it('remember keeps two saves made together', async () => {
    const stored: Record<string, unknown> = {};
    load.mockImplementation(async () => {
      await Promise.resolve();
      return { ...stored };
    });
    save.mockImplementation((cookies: Record<string, unknown>) => {
      Object.assign(stored, cookies);
      return Promise.resolve();
    });

    await Promise.all([service.remember('a', 1), service.remember('b', 2)]);

    expect(stored).toEqual({ '1': 'a', '2': 'b' });
  });
});
