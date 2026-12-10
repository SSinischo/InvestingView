import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  Brush,
  Circle,
  Flag,
  GitFork,
  Info,
  Minus,
  MessageSquare,
  MoveHorizontal,
  MoveVertical,
  Plus,
  RectangleHorizontal,
  Ruler,
  Spline,
  Slash,
  TrendingDown,
  TrendingUp,
  Triangle,
  Type,
  Columns3,
  SeparatorVertical,
  type LucideIcon,
} from 'lucide-react';
import type { DrawingStyle, DrawingType } from '../../store/drawings';

export interface ToolDef {
  type: DrawingType;
  label: string;
  icon: LucideIcon;
  /** clicks required: 1, 2, 3; 0 = freehand; -1 = open-ended path */
  points: number;
  style?: Partial<DrawingStyle>;
}

export interface ToolGroup {
  id: string;
  label: string;
  tools: ToolDef[];
}

export const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618, 2.618, 3.618, 4.236];
export const FIB_DEFAULT = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618, 2.618];
export const FIB_COLORS = ['#787b86', '#f23645', '#ff9800', '#4caf50', '#089981', '#00bcd4', '#787b86', '#2962ff', '#f23645', '#9c27b0', '#e91e63'];

export const TOOL_GROUPS: ToolGroup[] = [
  {
    id: 'lines',
    label: 'Lines',
    tools: [
      { type: 'trendline', label: 'Trend line', icon: Slash, points: 2 },
      { type: 'ray', label: 'Ray', icon: ArrowUpRight, points: 2 },
      { type: 'infoline', label: 'Info line', icon: Info, points: 2, style: { showLabel: true } },
      { type: 'extended', label: 'Extended line', icon: MoveHorizontal, points: 2 },
      { type: 'arrow', label: 'Arrow', icon: ArrowRight, points: 2 },
      { type: 'hline', label: 'Horizontal line', icon: Minus, points: 1 },
      { type: 'hray', label: 'Horizontal ray', icon: ArrowRight, points: 1 },
      { type: 'vline', label: 'Vertical line', icon: SeparatorVertical, points: 1 },
      { type: 'crossline', label: 'Cross line', icon: Plus, points: 1 },
    ],
  },
  {
    id: 'channels',
    label: 'Channels & pitchforks',
    tools: [
      { type: 'channel', label: 'Parallel channel', icon: Columns3, points: 3, style: { fill: '#2962ff', fillOpacity: 0.1 } },
      { type: 'pitchfork', label: 'Pitchfork', icon: GitFork, points: 3 },
    ],
  },
  {
    id: 'fib',
    label: 'Fibonacci',
    tools: [
      { type: 'fib', label: 'Fib retracement', icon: Spline, points: 2, style: { levels: FIB_DEFAULT, fillOpacity: 0.08 } },
      { type: 'fibext', label: 'Trend-based fib extension', icon: Spline, points: 3, style: { levels: [0, 0.618, 1, 1.618, 2.618], fillOpacity: 0.08 } },
    ],
  },
  {
    id: 'shapes',
    label: 'Shapes',
    tools: [
      { type: 'rect', label: 'Rectangle', icon: RectangleHorizontal, points: 2, style: { fill: '#2962ff', fillOpacity: 0.15 } },
      { type: 'ellipse', label: 'Ellipse', icon: Circle, points: 2, style: { fill: '#9c27b0', fillOpacity: 0.15 } },
      { type: 'triangle', label: 'Triangle', icon: Triangle, points: 3, style: { fill: '#ff9800', fillOpacity: 0.15 } },
      { type: 'path', label: 'Path', icon: Spline, points: -1 },
      { type: 'brush', label: 'Brush', icon: Brush, points: 0 },
    ],
  },
  {
    id: 'annotations',
    label: 'Annotations',
    tools: [
      { type: 'text', label: 'Text', icon: Type, points: 1, style: { fontSize: 14 } },
      { type: 'callout', label: 'Callout', icon: MessageSquare, points: 2, style: { fontSize: 13 } },
      { type: 'arrowup', label: 'Arrow mark up', icon: ArrowUp, points: 1 },
      { type: 'arrowdown', label: 'Arrow mark down', icon: ArrowDown, points: 1 },
      { type: 'flag', label: 'Flag mark', icon: Flag, points: 1 },
    ],
  },
  {
    id: 'projection',
    label: 'Forecasting & measuring',
    tools: [
      { type: 'long', label: 'Long position', icon: TrendingUp, points: 1 },
      { type: 'short', label: 'Short position', icon: TrendingDown, points: 1 },
      { type: 'pricerange', label: 'Price range', icon: MoveVertical, points: 2 },
      { type: 'daterange', label: 'Date range', icon: MoveHorizontal, points: 2 },
      { type: 'measure', label: 'Date & price range', icon: Ruler, points: 2 },
    ],
  },
];

export const TOOL_MAP: Record<string, ToolDef> = Object.fromEntries(TOOL_GROUPS.flatMap((g) => g.tools).map((t) => [t.type, t]));

export const DEFAULT_STYLE: DrawingStyle = { color: '#2962ff', width: 2, dash: 0 };

export const DRAW_COLORS = ['#2962ff', '#f23645', '#089981', '#ff9800', '#9c27b0', '#fbc02d', '#00bcd4', '#e91e63', '#787b86', '#ffffff', '#000000'];
