import { TARIFF_LEVELS, type TariffLevel, type TariffTierId } from '../tariffs/tariffsData';

/** Executive is not sold: public pages list only the four tariffs. */
export type PublicTierId = Exclude<TariffTierId, 'exec'>;

export const PUBLIC_TARIFF_LEVELS: readonly (TariffLevel & { readonly id: PublicTierId })[] =
  TARIFF_LEVELS.filter(
    (level): level is TariffLevel & { readonly id: PublicTierId } => level.id !== 'exec',
  );
