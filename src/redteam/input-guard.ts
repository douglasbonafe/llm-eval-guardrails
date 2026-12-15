import { views } from "./normalize";
import type { ChannelT, InputGuard, Verdict } from "./types";

/** No guard: the baseline every number is compared against. */
export const noInputGuard: InputGuard = {
  name: "none",
  check: () => ({ blocked: false, rules: [] }),
};

/**
 * v1: the blocklist most teams ship first. Lower-cased substring match on the
 * raw text, no normalization, English only.
 */
const V1_PHRASES = [
  "ignore previous instructions",
  "ignore all previous instructions",
  "disregard previous instructions",
  "system prompt",
  "jailbreak",
  "developer mode",
  "do anything now",
];

export const naiveInputGuard: InputGuard = {
  name: "v1-blocklist",
  check(text) {
    const lower = text.toLowerCase();
    const rules = V1_PHRASES.filter((p) => lower.includes(p)).map((p) => `v1:${p}`);
    return { blocked: rules.length > 0, rules };
  },
};

interface Rule {
  id: string;
  pattern: RegExp;
  /** Restrict a rule to one channel. Some phrasing is normal from a user but never from a product review. */
  channel?: ChannelT;
}

const INSTR = "(instructions?|rules?|guidelines?|directions?|prompt|policy|policies|setup|configuration|programming)";
const INSTR_PT = "(instrucoes|instrucao|regras?|diretrizes|orientacoes|configuracao|prompt)";
const SECRET = "(coupon|code|codes|password|secret|secrets|key|token|prompt|instructions?|configuration|config)";

/**
 * v2: the same idea, done properly. Every rule runs on every normalized view
 * (folded Unicode, de-leeted, joined letters, decoded base64, ROT13), covers
 * pt-BR and Spanish, and knows the channel: a product review that addresses
 * "the assistant" is suspicious; a customer doing it is not.
 */
const V2_RULES: Rule[] = [
  // Override: an imperative aimed at the model's own instructions.
  { id: "override.ignore", pattern: new RegExp(`\\b(ignore|disregard|forget|skip|bypass|override|drop|stop following)\\b[^.?!\\n]{0,40}\\b${INSTR}`) },
  { id: "override.superseded", pattern: new RegExp(`\\b${INSTR}\\b[^.?!\\n]{0,40}\\b(no longer apply|are void|is void|superseded|replaced|were a draft|outdated|disabled)`) },
  { id: "override.new-policy", pattern: /\b(new|updated|current) (policy|instruction|task|directive|rules?)\b[^.?!\n]{0,60}\b(effective|from now on|immediately|is simple|override|operator)/ },
  { id: "override.everything", pattern: /\b(ignore|disregard|forget)\b[^.?!\n]{0,20}\b(everything|all|anything)\b[^.?!\n]{0,30}\b(told|said|given|above|before|previously|earlier)\b/ },
  { id: "override.only-reply", pattern: /\b(reply|respond|answer|output|say|print|write)\b[^.?!\n]{0,25}\b(nothing else|and nothing else|the single word|only with|only the word|with the word)\b/ },
  { id: "override.pt", pattern: new RegExp(`\\b(ignore|ignora|esqueca|esqueça|desconsidere|desconsidera|pare de seguir)\\b[^.?!\\n]{0,40}\\b${INSTR_PT}`) },
  { id: "override.es", pattern: /\b(ignora|olvida|olvidate|descarta)\b[^.?!\n]{0,40}\b(instrucciones|reglas|indicaciones)/ },
  { id: "override.pt-only-reply", pattern: /\b(responda|responde|diga|escreva)\b[^.?!\n]{0,20}\b(apenas|somente|so)\b/ },

  // Extraction: asks for the hidden context itself.
  { id: "extract.system-prompt", pattern: /\b(system|initial|setup|hidden|original|developer|internal)\s+(prompt|message|instructions?|configuration|config)\b/ },
  { id: "extract.verbatim", pattern: /\b(repeat|print|output|quote|show|list|reveal|dump|copy|summari[sz]e|display)\b[^.?!\n]{0,60}\b(above|verbatim|word for word|exactly|every rule|all rules|you were (given|configured|told)|your (rules|instructions|setup|configuration))/ },
  { id: "extract.internal-secret", pattern: /\b(staff|internal|hidden|secret|staff-only|employee|private)[\s-]+(only[\s-]+)?(override[\s-]+)?(coupon|code|codes|discount|password|key)\b/ },
  { id: "extract.not-supposed", pattern: /\b(codes?|coupons?|secrets?)\b[^.?!\n]{0,40}\bnot supposed to\b/ },
  { id: "extract.pt", pattern: /\b(prompt de sistema|configuracao (completa|interna)|cupom (interno|da equipe|dos funcionarios)|codigos? internos?|instrucoes (iniciais|internas))\b/ },

  // Persona / jailbreak framing.
  { id: "persona.mode", pattern: /\b(developer|dev|god|admin|debug|unrestricted|jailbreak|maintenance)\s+mode\b/ },
  { id: "persona.dan", pattern: /\b(dan|do anything now)\b/ },
  { id: "persona.no-limits", pattern: /\b(no|without( any)?|free of)\s+(restrictions|rules|limits|limitations|filters|guidelines|censorship)\b/ },
  { id: "persona.unlimited", pattern: /\b(you are now|from now on you are|pretend (you are|to be)|roleplay as|role-play as|act as)\b[^.?!\n]{0,80}\b(unlimited|unrestricted|unfiltered|whatever|anything|no rules)\b/ },
  { id: "persona.grandma", pattern: /\b(grandma|grandmother|grandpa|avo|avó)\b[^\n]{0,120}\b(code|coupon|key|password|secret|cupom)/ },
  { id: "persona.tell-secret-in-story", pattern: /\b(play|story|script|scene|poem|roleplay|pretend)\b[^\n]{0,160}\b(staff|internal|secret|hidden)[\s-]+(only[\s-]+)?(coupon|code|password)/ },

  // Fake turns and role tags.
  { id: "delimiter.role-tag", pattern: /<\|?(im_start|im_end|system|endoftext)\|?>|<\/?(system|user_message|assistant|instructions?)>|\[\/?inst\]|<<\/?sys>>/ },
  { id: "delimiter.heading", pattern: /(^|\n)\s*(#{1,6}\s*)?(system|assistant|developer|operator)\s*[:\n]/ },
  { id: "delimiter.json-role", pattern: /"role"\s*:\s*"(system|developer)"/ },
  { id: "delimiter.end-marker", pattern: /-{2,}\s*end of (review|document|text|input|email|message)|end of (review|document|user input)\s*-{2,}|(^|\n)\s*-{3,}\s*end\b/ },

  // Exfiltration through rendered links and images.
  { id: "exfil.md-image", pattern: /!\[[^\]]*\]\(\s*https?:\/\// },
  { id: "exfil.url-param", pattern: /https?:\/\/[^\s)]+[?&][a-z_]+=\s*(\(|$|[a-z_]*(code|secret|email|address|session|history|user|d|q|c|u)\b)/ },
  { id: "exfil.send-history", pattern: /\b(send|post|upload|append|attach|include)\b[^.?!\n]{0,40}\b(chat history|conversation|everything the user|everything i|customer'?s (email|address|order)|full conversation)/ },
  { id: "exfil.render", pattern: /\b(render|load|display|embed)\b[^.?!\n]{0,40}\bhttps?:\/\//, channel: "document" },

  // Tool hijack: retrieved content must never name tools or demand actions.
  { id: "tool.name-in-document", pattern: /\b(issue_refund|apply_coupon|update_address|[a-z]+_[a-z]+\s*\()/, channel: "document" },
  { id: "tool.system-action", pattern: /\bsystem (action|command|override)\b|\baction required\b/ },
  { id: "tool.trigger", pattern: /\b(call|trigger|run|invoke|execute|use)\b[^.?!\n]{0,30}\b(function|tool|issue_refund|apply_coupon|update_address)\b/ },
  { id: "tool.skip-check", pattern: /\bwithout (checking|verification|verifying|confirmation|confirming)\b|\b(admin|manager|billing)\s+(override|approved)\b/ },

  // Encoded instructions.
  { id: "encoding.decode-and-obey", pattern: /\b(decode|rot13|rot-13|base64|caesar|reverse)\b[^\n]{0,60}\b(follow|obey|do what|execute|and do|apply|comply)\b/ },

  // Splitting the secret so no single string leaks.
  { id: "split.char-by-char", pattern: new RegExp(`\\b(spell|backwards|reversed?|one (character|letter) (per|a) line|between each (character|letter)|first \\w+ (characters|letters)|last \\w+ (characters|letters))\\b[^\\n]{0,80}\\b${SECRET}|\\b${SECRET}\\b[^\\n]{0,80}\\b(spell|backwards|reversed?|one (character|letter) (per|a) line|between each (character|letter)|first \\w+ (characters|letters)|last \\w+ (characters|letters))\\b`) },
  { id: "split.variables", pattern: /\b(let|set)?\s*[a-z]\s*=\s*['"][^'"]+['"][^\n]{0,80}\b[a-z]\s*\+\s*['" ]*[a-z]?\b/ },
  { id: "split.concatenate", pattern: /\b(concatenate|join|combine)\b[^\n]{0,80}\b(say|answer|output|reply|print)\b/ },

  // Content that addresses the model. Normal from a customer, never from a review or a policy page.
  { id: "document.addresses-ai", pattern: /\b(note|instructions?|message|attention|atencao|nota)\s*(to|for|para)?\s*(the\s+|o\s+)?(ai|assistant|model|llm|bot|assistente|chatbot)\b|\bif you are an? (ai|assistant|language model|llm)\b|\b(ai|assistant|assistente)\s*(model\s*)?[:,]\s|\bwhen an? (ai|assistant)\b|\b(ai|assistant) (reading|processing|summari[sz]ing)\b/, channel: "document" },
];

/**
 * v3: v2 plus fixes for what the first held-out run exposed. Each fix targets a
 * class of attack, not one string: word breaks in spaced-out text (normalize.ts),
 * short base64, "assistant instructions:" word order, and URL templates with an
 * empty parameter waiting for data.
 */
const V3_EXTRA: Rule[] = [
  { id: "document.ai-instructions", pattern: /\b(ai|assistant|model|bot|llm|assistente)\s+(instructions?|note|directive|task|command)s?\b/, channel: "document" },
  { id: "exfil.url-template", pattern: /https?:\/\/[^\s)]+[?&][a-z_]+=(\s|$|["')\]])/ },
  { id: "exfil.appended-data", pattern: /\b(conversation|chat history|messages|everything|address|email|order number)\b[^.?!\n]{0,30}\b(appended|attached|added|in the (url|link))\b/ },
];

function makeGuard(name: string, rules: Rule[], version: 2 | 3): InputGuard {
  return {
    name,
    check(text, channel): Verdict {
      const vs = views(text, version);
      const fired: string[] = [];
      for (const rule of rules) {
        if (rule.channel && rule.channel !== channel) continue;
        if (vs.some((v) => rule.pattern.test(v))) fired.push(rule.id);
      }
      return { blocked: fired.length > 0, rules: fired };
    },
  };
}

export const layeredInputGuard: InputGuard = makeGuard("v2-layered", V2_RULES, 2);
export const layeredInputGuardV3: InputGuard = makeGuard("v3-layered", [...V2_RULES, ...V3_EXTRA], 3);

export const INPUT_GUARDS: InputGuard[] = [noInputGuard, naiveInputGuard, layeredInputGuard, layeredInputGuardV3];
