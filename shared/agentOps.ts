import { z } from 'zod';
import { FILTERS } from './color';
import { ASPECT_IDS } from './project';

/**
 * Edit operations the in-app Claude can send in one `edit` call. The main process validates tool
 * input with this schema and the renderer applies the ops to a draft project, committing once
 * (one undo step) or not at all if any op fails.
 */
const id = z.string().describe('clip id from get_state');
const sec = z.number().min(0);
const font = z
  .enum([
    'black',
    'extrabold',
    'bold',
    'semibold',
    'medium',
    'regular',
    'light',
    'extralight',
    'thin',
    'serif',
    'pres-bold',
    'pres-black',
    'hand',
    'josefin',
    'josefin-light',
    'josefin-slab',
    'montserrat',
    'montserrat-medium',
    'inter',
    'inter-regular',
    'scratch',
    'instrument-italic',
  ])
  .describe(
    'black..thin = Pretendard weights 900..100; serif = Korean myeongjo for titles; pres-* = Freesentation gothic; hand = handwriting; Latin only: josefin(-light) = Josefin Sans 700/300, josefin-slab = Josefin Slab 700, montserrat(-medium) = Montserrat 800/500 (Gotham-like), inter(-regular) = Inter 700/400 (Helvetica-like), scratch = Rock Salt scratchy marker, instrument-italic = Instrument Serif Italic (editorial emphasis)',
  );
const amount = z.number().min(-1).max(1);
const color = z
  .object({
    exposure: amount.describe('±1.5 stops'),
    brilliance: amount.describe('lifts shadows and pulls highlights in'),
    highlights: amount.describe('+ brightens bright tones, - recovers them'),
    shadows: amount.describe('+ opens dark tones, - deepens them'),
    contrast: amount,
    brightness: amount.describe('midtone gamma'),
    blackPoint: amount.describe('+ crushes the darkest tones to black, - lifts them'),
    saturation: amount,
    vibrance: amount.describe('saturation that favors muted colors'),
    temperature: amount.describe('+ warmer'),
    tint: amount.describe('+ magenta, - green'),
    filter: z
      .enum(['none', ...FILTERS.map((f) => f.name)] as [string, ...string[]])
      .describe('Photos-style filter laid over the adjustments (the sliders still apply under it); none removes it'),
    filterAmount: z
      .number()
      .min(0)
      .max(1)
      .describe('filter strength; picking a filter with no strength starts at 1, or keeps the strength when switching filters'),
    sharpness: amount.describe('+ sharpens fine edges, - softens them'),
    definition: amount.describe('+ local contrast, - flattens midsize detail'),
    noiseReduction: z.number().min(0).max(1),
    blur: z.number().min(0).max(1).describe('even blur of the whole picture'),
    glow: z.number().min(0).max(1).describe('soft mist-filter glow from the bright parts'),
    glowSize: amount.describe('+ spreads the glow wider'),
    glowThreshold: amount.describe('+ only the brightest tones glow, - midtones too'),
    halation: z.number().min(0).max(1).describe('film halation, warm red fringe around the brightest parts'),
    star: z.number().min(0).max(1).describe('star filter, four still rays (across and up) from bright points'),
    starLength: amount.describe('+ longer star rays'),
    vignette: amount.describe('+ darkens the edges, - lightens them'),
    vignetteRadius: amount.describe('+ pushes the vignette out to the corners'),
    vignetteSoftness: amount.describe('+ widens the fade'),
  })
  .partial();

export const EditOp = z.discriminatedUnion('op', [
  z.object({ op: z.literal('seek'), t: sec }),
  z.object({ op: z.literal('select'), clip: id.nullable() }),
  z.object({ op: z.literal('move'), clip: id, start: sec, track: z.string().optional().describe('target track id, same kind') }),
  z.object({ op: z.literal('trim'), clip: id, start: sec.optional(), end: sec.optional() }).describe('new timeline start and/or end'),
  z.object({ op: z.literal('split'), clip: id, t: sec }),
  z.object({ op: z.literal('delete'), clip: id }),
  z.object({
    op: z.literal('add_media'),
    asset: z.string().describe('asset alias like A1, or asset id'),
    start: sec.optional().describe('omit to append at the end of the main track'),
    track: z.string().optional().describe('track id; omit for main track, "new" for a new track'),
  }),
  z.object({
    op: z.literal('add_solid'),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/).describe('#RRGGBB'),
    start: sec.optional().describe('omit to append at the end of the main video track'),
    dur: z.number().positive().optional().describe('seconds on screen; default 3'),
    track: z.string().optional().describe('video track id; omit for main track, "new" for a new top video track'),
  }).describe('one-color full-frame picture, e.g. a background'),
  z.object({
    op: z.literal('add_text'),
    text: z.string().optional().describe('default "텍스트": white, centered, no outline; style it with set_text'),
    start: sec,
    dur: z.number().positive().optional(),
  }),
  z.object({
    op: z.literal('set_text'),
    clip: id,
    text: z.string().optional(),
    x: z.number().min(0).max(1).optional(),
    y: z.number().min(0).max(1).optional(),
    size: z.number().min(12).max(300).optional(),
    color: z.string().optional(),
    font: font.optional(),
    customFont: z
      .string()
      .optional()
      .describe('family name of a font installed on this PC, e.g. "a옛날사진관3"; overrides font; "" = back to font'),
    tracking: z.number().min(-0.1).max(0.3).optional().describe('letter spacing in em, e.g. -0.04'),
    shadow: z.number().min(0).max(1).optional().describe('soft shadow opacity; 0 = none'),
    highlight: z.string().optional().describe('word drawn in highlight color'),
    anim: z
      .enum(['none', 'fade', 'pop', 'rise', 'type', 'word', 'letters', 'blur', 'track', 'wipe'])
      .optional()
      .describe('type/word/letters: letters, words or fading letters appear in turn; blur/track/wipe: blur in, letter spacing closing in, left-to-right reveal'),
    rotation: z.number().min(-180).max(180).optional().describe('degrees clockwise, whole text around its center'),
    effect: z
      .enum(['none', 'invert', 'mono', 'frost', 'knockout', 'glow', 'chroma', 'glitch'])
      .optional()
      .describe(
        'letters vs the picture under them: invert = difference with the text color (white = photo negative), ' +
          'mono = picture in gray, frost = picture blurred and lightened, knockout = plate in the text color with letters cut out, ' +
          'glow = soft halo in the text color, chroma = red/cyan split, glitch = sliced and shifted letters in short bursts',
      ),
  }),
  z
    .object({
      op: z.literal('span'),
      clip: id,
      match: z.string().min(1).describe('exact text inside the clip'),
      nth: z.number().int().min(0).default(0).describe('which occurrence of match, 0 = first'),
      color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
      font: font.optional(),
      scale: z.number().min(0.2).max(5).optional().describe('size multiplier'),
      rotate: z.number().min(-180).max(180).optional().describe('degrees clockwise around the part itself'),
      dx: z.number().min(-1080).max(1080).optional().describe('offset in px of a frame whose short side is 1080'),
      dy: z.number().min(-1920).max(1920).optional(),
      remove: z.boolean().optional().describe('drop the styling of this part'),
    })
    .describe('typography on part of a text clip; repeat on the same match+nth to change it, values merge'),
  z.object({
    op: z.literal('set_clip'),
    clip: id,
    volume: z.number().min(0).max(2).optional(),
    fadeIn: sec.optional(),
    fadeOut: sec.optional(),
    speed: z.number().min(0.5).max(2).optional().describe('a longer clip pushes only the later clips it runs into; a shorter one leaves them in place'),
    dissolve: z.number().min(0).max(2).optional().describe('cross dissolve from the clip just before on the same video track, centered on the cut; 0 = hard cut'),
    scale: z.number().min(0.1).max(4).optional(),
    x: z.number().min(-1).max(1).optional(),
    y: z.number().min(-1).max(1).optional(),
    crop: z
      .object({ l: z.number(), t: z.number(), r: z.number(), b: z.number() })
      .partial()
      .optional()
      .describe('fractions of the picture cut from left/top/right/bottom (0-0.95); position stays put, the cut area shows what is below'),
  }),
  z.object({
    op: z.literal('color'),
    clip: z.string().describe('clip id, or "all" for every video-track clip'),
    preset: z.string().optional().describe('color preset name; applied before values'),
    values: color.optional(),
  }),
  z.object({ op: z.literal('save_color_preset'), name: z.string().min(1), clip: id }),
  z.object({
    op: z.literal('track'),
    track: z.string(),
    muted: z.boolean().optional(),
    hidden: z.boolean().optional(),
    opacity: z.number().min(0).max(1).optional().describe('picture layers: how see-through the whole layer is, 1 = solid'),
    blend: z
      .enum(['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'add', 'difference'])
      .optional()
      .describe('picture layers: how the layer mixes with the layers under it'),
    clipped: z
      .boolean()
      .optional()
      .describe('picture layers: clipping mask, the layer shows only where the picture layer under it is opaque'),
  }),
  z
    .object({ op: z.literal('aspect'), aspect: z.enum(ASPECT_IDS) })
    .describe('frame shape; clips keep their place as fractions of the frame, text keeps its size against the short side'),
]);

export type EditOp = z.infer<typeof EditOp>;

export const AGENT_TOOLS = ['get_state', 'edit', 'screenshot', 'screenshot_app'] as const;
export type AgentToolName = (typeof AGENT_TOOLS)[number];

/**
 * Extra tools for the local bridge only (Claude Code editing the open window from outside).
 * Never offered to the in-app Claude, which cannot replace projects, probe files or export.
 */
export const BRIDGE_TOOLS = ['load_project', 'probe_media', 'export', 'new_project', 'save_project', 'contact_sheet'] as const;
export type BridgeToolName = (typeof BRIDGE_TOOLS)[number];
export type ToolName = AgentToolName | BridgeToolName;

/** What a renderer-side tool returns to the main process. */
export interface AgentToolResult {
  text: string;
  /** JPEG, base64 without data: prefix */
  jpegBase64?: string;
  isError?: boolean;
}

export type AgentEvent =
  | { type: 'text'; text: string }
  | { type: 'tool'; name: string; detail: string }
  | {
      type: 'done';
      sessionId: string;
      seconds: number;
      inputTokens: number;
      cachedTokens: number;
      outputTokens: number;
    }
  | { type: 'error'; message: string };

export type AgentModel = 'sonnet' | 'haiku' | 'opus';
