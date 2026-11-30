import nodemailer from "nodemailer";

const clean = (value) => typeof value === "string" ? value.trim() : "";
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
}[character]));

const REMINDER_COPY = {
  three_day: { subject: "Equipment return due in 3 days", intro: "Your borrowed equipment is due in three days." },
  one_day: { subject: "Equipment return due tomorrow", intro: "Your borrowed equipment is due tomorrow." },
  due_today: { subject: "Equipment return due today", intro: "Your borrowed equipment is due today." },
  overdue: { subject: "Equipment return is overdue", intro: "Our records show that your borrowed equipment is overdue." },
};

export function createMailer(env = process.env) {
  const host = clean(env.SMTP_HOST);
  const user = clean(env.SMTP_USER);
  const pass = clean(env.SMTP_PASS);
  const from = clean(env.SMTP_FROM) || user;
  const port = Number(env.SMTP_PORT) || 587;
  const secure = /^(1|true|yes)$/i.test(clean(env.SMTP_SECURE)) || port === 465;
  const configured = Boolean(host && from && ((user && pass) || (!user && !pass)));
  const transporter = configured ? nodemailer.createTransport({
    host,
    port,
    secure,
    ...(user ? { auth: { user, pass } } : {}),
  }) : null;

  return {
    enabled: Boolean(transporter),
    async sendReminder({ to, name, equipmentName, dueDate, reminderType }) {
      if (!transporter) throw new Error("SMTP is not configured.");
      const copy = REMINDER_COPY[reminderType];
      if (!copy) throw new Error("Unknown reminder type.");

      const safeName = escapeHtml(name || "borrower");
      const safeEquipmentName = escapeHtml(equipmentName);
      const safeDueDate = escapeHtml(dueDate);
      const contact = clean(env.CONTACT_EMAIL);
      const contactLine = contact ? ` If you have questions, contact ${contact}.` : "";
      const text = `${copy.intro}\n\nEquipment: ${equipmentName}\nReturn by: ${dueDate}\n\nPlease return the equipment to the campus equipment office.${contactLine}`;
      const html = `<p>Hello ${safeName},</p><p>${escapeHtml(copy.intro)}</p><p><strong>Equipment:</strong> ${safeEquipmentName}<br><strong>Return by:</strong> ${safeDueDate}</p><p>Please return the equipment to the campus equipment office.${contact ? ` If you have questions, contact <a href="mailto:${escapeHtml(contact)}">${escapeHtml(contact)}</a>.` : ""}</p>`;

      return transporter.sendMail({ from, to, subject: copy.subject, text, html });
    },
  };
}
