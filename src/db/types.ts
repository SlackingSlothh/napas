export type Profile = {
  name: string;
  skills: string[];
  targetRateIdr: number;
  annualSalaryIdr: number;
  supportCostPct: number;
  billableHoursPerYear: number;
  bufferPct: number;
  taxPct: number;
};

export type WbsItem = {
  id: string;
  title: string;
  estimatedHours: number; // tidak pernah berubah
  delayHours: number;
  actualHours: number | null;
  status: "NOT_STARTED" | "IN_PROGRESS" | "BLOCKED" | "DONE";
  completedAt: string | null;
};

export type Wbs = {
  projectStartDate: string; // YYYY-MM-DD, tidak berubah
  scheduleVersion: number;
  items: WbsItem[];
  delayLog: { itemId: string; hours: number; note?: string; at: string }[];
};
