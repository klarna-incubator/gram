import { defineEmailTemplate } from "../EmailNotificationProvider.js";

const subject = `{{model.name}} threat model created`;

const template = `
Hi {{owner.name}}!
{{#if missingTeamEmail}}{{missingTeamEmail}}{{/if}}
A new threat model has been created for {{model.name}}.

You can access the threat model here: {{model.link}}

---
{{#if contact}}{{#if contact.name}}
Please reach out to {{contact.name}} with any questions or feedback about the threat model process.
{{/if}}{{/if}}
`.trim();

export const renderModelCreatedTemplate = defineEmailTemplate(
  subject,
  template,
  (base) => {
    const recipients = [base.owner];
    const cc = base.contact?.email ? [base.contact] : [];
    return {
      cc,
      recipients,
      ...base,
    };
  }
);
