-- Picking tablets now work at a stock location (Main Yard, McSloys Yard, ...), and some of
-- them work off site on 4G through the Cloudflare tunnel.
--   Device.LocationId                 the dbo.StockLocation the tablet last reported it is working at.
--   Device.DeviceKey                  a secret issued to the tablet when it registers on the site
--                                     network; it is what lets the tablet use the picking API
--                                     through the tunnel, where there is no other login.
--   DispatchOrder_Picked.LocationId   where the pallet was picked, so dispatch takes the stock
--                                     off that yard's count. NULL on every earlier pick.
-- Run once against GbEvergreen. Idempotent. Additive only.
IF COL_LENGTH('dbo.Device', 'LocationId') IS NULL
    ALTER TABLE dbo.Device ADD LocationId int NULL;
GO
IF COL_LENGTH('dbo.Device', 'DeviceKey') IS NULL
    ALTER TABLE dbo.Device ADD DeviceKey nvarchar(64) NULL;
GO
IF COL_LENGTH('dbo.DispatchOrder_Picked', 'LocationId') IS NULL
    ALTER TABLE dbo.DispatchOrder_Picked ADD LocationId int NULL;
GO
