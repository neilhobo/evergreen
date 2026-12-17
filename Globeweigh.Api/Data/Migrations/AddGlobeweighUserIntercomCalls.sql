-- Whether a user gets the weighbridge intercom's incoming-call card (TauriAdmin, over every page).
--
-- A per-user setting, shown and changed in Admin > Staff (Login) > Selected Details > Custom
-- Configurations. NULL = not set for this person, so their role decides (Role Config tab,
-- dbo.GlobeweighRoleConfig; built in: Sales do not get the calls, everyone else does). 1 / 0 = set for this person, whatever their role. Nullable on
-- purpose, so a new Sales user is off without anyone having to remember to switch it.
--
-- See Auth/IntercomCallAccess.cs (the rule), IntercomController.GetCall (where it is enforced)
-- and StaffController (where it is set).
IF COL_LENGTH('dbo.GlobeweighUser', 'IntercomCalls') IS NULL
    ALTER TABLE dbo.GlobeweighUser ADD IntercomCalls bit NULL;
GO
