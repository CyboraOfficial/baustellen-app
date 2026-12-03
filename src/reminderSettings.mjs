export function getReminderSettings(source = {}) {
  return {
    proformaReminderEnabled: source?.proformaReminderEnabled !== false && source?.proformaReminderEnabled !== "false",
    statusReminderEnabled: source?.statusReminderEnabled !== false && source?.statusReminderEnabled !== "false"
  };
}

export function isReminderEnabled(type, settings) {
  if (type === "proforma") return settings.proformaReminderEnabled;
  if (type === "start" || type === "done" || type === "billing") return settings.statusReminderEnabled;
  return true;
}
