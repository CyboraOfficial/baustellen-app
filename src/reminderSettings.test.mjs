import { strict as assert } from "node:assert";
import { test } from "node:test";
import { getReminderSettings, isReminderEnabled } from "./reminderSettings.mjs";

test("fehlende Einstellungen behalten beide Erinnerungsarten bei", () => {
  assert.deepEqual(getReminderSettings(), { proformaReminderEnabled: true, statusReminderEnabled: true });
  assert.deepEqual(getReminderSettings({ proformaReminderDays: 14 }), { proformaReminderEnabled: true, statusReminderEnabled: true });
  assert.deepEqual(getReminderSettings(null), { proformaReminderEnabled: true, statusReminderEnabled: true });
});

test("gespeicherte Schalter werden unabhängig wiederhergestellt", () => {
  assert.deepEqual(getReminderSettings({ proformaReminderEnabled: false, statusReminderEnabled: true }), {
    proformaReminderEnabled: false,
    statusReminderEnabled: true
  });
  assert.deepEqual(getReminderSettings({ proformaReminderEnabled: true, statusReminderEnabled: "false" }), {
    proformaReminderEnabled: true,
    statusReminderEnabled: false
  });
  assert.deepEqual(getReminderSettings({}), { proformaReminderEnabled: true, statusReminderEnabled: true });
});

test("Schalter filtern ihre Benachrichtigungsarten unabhängig", () => {
  const noProforma = getReminderSettings({ proformaReminderEnabled: false });
  assert.equal(isReminderEnabled("proforma", noProforma), false);
  for (const type of ["start", "done", "billing"]) assert.equal(isReminderEnabled(type, noProforma), true);

  const noStatus = getReminderSettings({ statusReminderEnabled: false });
  assert.equal(isReminderEnabled("proforma", noStatus), true);
  for (const type of ["start", "done", "billing"]) assert.equal(isReminderEnabled(type, noStatus), false);
  assert.equal(isReminderEnabled("other", noStatus), true);
});
