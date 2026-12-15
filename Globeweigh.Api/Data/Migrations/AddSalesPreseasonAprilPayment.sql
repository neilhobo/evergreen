-- April Payment: a tick on a preseason order saying it is paid for in April. The reps had been
-- typing "April Payment" into the notes; this is the same thing as a box. Ticked by the rep on
-- the sales order (mobile app, My Orders), copied onto the open order it becomes, where the
-- office can change it. A flag only: nothing prints it and nothing is priced from it.
-- Named to run after AddSalesOrderTables.sql (alphabetical). Idempotent.
SET QUOTED_IDENTIFIER ON;
GO
IF COL_LENGTH('dbo.DispatchOrder', 'AprilPayment') IS NULL
    ALTER TABLE dbo.DispatchOrder ADD AprilPayment BIT NOT NULL
        CONSTRAINT DF_DispatchOrder_AprilPayment DEFAULT (0);
GO
IF OBJECT_ID('dbo.SalesOrder', 'U') IS NOT NULL AND COL_LENGTH('dbo.SalesOrder', 'AprilPayment') IS NULL
    ALTER TABLE dbo.SalesOrder ADD AprilPayment BIT NOT NULL
        CONSTRAINT DF_SalesOrder_AprilPayment DEFAULT (0);
GO
