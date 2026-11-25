-- Pallet stock takes set ONLY the products entered on them (like bag stock takes).
-- Until now a take was a full snapshot of its location: making it current marked every
-- product that was not on it out of stock. IsPartial tells the two kinds apart so the
-- takes already made current keep meaning what they meant when they were applied:
--   0 = legacy full snapshot (a product not on the take had no stock at that location)
--   1 = sets the listed products only; everything else is left as it was
-- Every take made current from this release on is stamped 1 by the API.
-- Idempotent; run once against GbEvergreen.
IF COL_LENGTH('dbo.StockTake', 'IsPartial') IS NULL
    ALTER TABLE dbo.StockTake ADD IsPartial bit NOT NULL CONSTRAINT DF_StockTake_IsPartial DEFAULT (0);
GO
