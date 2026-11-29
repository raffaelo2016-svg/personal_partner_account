import apiClient from './client';

export interface CasesStatusRow {
  status: string;
  count: number;
}

export interface CasesPartnerRow {
  partner_id: string;
  company_name: string;
  count: number;
}

export interface CasesAnalyticsData {
  total: number;
  by_status: CasesStatusRow[];
  by_group: {
    before_court: number;
    in_court: number;
    completed: number;
  };
  by_partner: CasesPartnerRow[];
  without_movement: number;
  new_last_30_days: number;
  in_realization: number;
  in_court_now: number;
  no_movement_days: number;
  generated_at: string;
}

export async function fetchCasesAnalytics(): Promise<CasesAnalyticsData> {
  const res = await apiClient.get<CasesAnalyticsData>('/admin/analytics/cases');
  return res.data;
}
