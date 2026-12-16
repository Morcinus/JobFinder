import { z } from "zod";
import type { Job } from "../shared/domain";

type Slot =
  | { kind: "value"; key: "company" | "position" }
  | { kind: "choose"; options: string[] }
  | { kind: "optional" | "tailor"; text: string };

export const choicesSchema = z.strictObject({
  values: z.array(z.strictObject({
    slot: z.number().int().min(0), choice: z.number().int().min(0), text: z.string().max(800),
  })).max(40),
  missing: z.array(z.string().max(250)).max(12),
});

export function coverTemplate(source: string) {
  const slots: Slot[] = [];
  const parts: (string | Slot)[] = [];
  let end = 0;
  for (const match of source.matchAll(/\{\{([^{}]*)\}\}/g)) {
    parts.push(source.slice(end, match.index));
    end = match.index + match[0].length;
    const token = match[1].trim();
    if (token === "company" || token === "position") {
      parts.push({ kind: "value", key: token });
      continue;
    }
    const [, kind, raw] = /^(choose|optional|tailor):\s*(.+)$/s.exec(token) ?? [];
    if (!raw?.trim()) throw new Error(`Invalid template token: ${token.slice(0, 100)}`);
    const text = raw.trim();
    if (kind === "choose") {
      const options = text.split("|").map((option) => option.trim());
      if (options.length < 2 || options.some((option) => !option)) throw new Error("Provide two or more choices separated by |.");
      slots.push({ kind, options });
    } else {
      slots.push({ kind: kind === "optional" ? "optional" : "tailor", text });
    }
    parts.push(slots.at(-1)!);
  }
  parts.push(source.slice(end));
  if (parts.some((part) => typeof part === "string" && /\{\{|\}\}/.test(part)) || slots.length > 40) {
    throw new Error("Check template braces and use at most 40 selectable or tailored passages.");
  }

  return {
    slots,
    render(job: Job, values: z.infer<typeof choicesSchema>["values"]) {
      const byIndex = new Map(values.map((value) => [value.slot, value]));
      if (values.length !== slots.length || byIndex.size !== slots.length) throw new Error("Codex did not resolve every template choice.");
      let index = 0;
      return parts.map((part) => {
        if (typeof part === "string") return part;
        if (part.kind === "value") return job[part.key] || `[${part.key}]`;
        const value = byIndex.get(index++);
        if (!value) throw new Error("Codex did not resolve every template choice.");
        if (part.kind === "optional") {
          if (value.choice > 1) throw new Error("Codex returned an invalid optional passage choice.");
          return value.choice ? part.text : "";
        }
        if (part.kind === "choose") {
          if (value.choice >= part.options.length) throw new Error("Codex returned an invalid template option.");
          return part.options[value.choice];
        }
        return value.text;
      }).join("").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
    },
  };
}
