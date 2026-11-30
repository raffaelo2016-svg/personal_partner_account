import apiClient from './client';

export type ProfileRole = 'partner' | 'admin' | 'super_admin' | 'agent';

export interface ProfileData {
  id: string;
  email: string;
  full_name: string | null;
  role: ProfileRole;
  position: string | null;
  phone: string | null;
  bio: string | null;
  working_hours: string | null;
  telegram: string | null;
  whatsapp: string | null;
  avatar_url: string | null;
  /** Заполнены только для партнёра. */
  company_name: string | null;
  company_inn: string | null;
  region: string | null;
}

export interface ProfileUpdatePayload {
  full_name?: string | null;
  position?: string | null;
  phone?: string | null;
  bio?: string | null;
  working_hours?: string | null;
  telegram?: string | null;
  whatsapp?: string | null;
}

/** Персональный администратор партнёра (GET /profile/manager). */
export interface ManagerProfileData {
  id: string;
  full_name: string | null;
  position: string | null;
  avatar_url: string | null;
  phone: string | null;
  working_hours: string | null;
  telegram: string | null;
  whatsapp: string | null;
  bio: string | null;
}

export async function getProfile(): Promise<ProfileData> {
  const { data } = await apiClient.get<ProfileData>('/profile');
  return data;
}

export async function updateProfile(payload: ProfileUpdatePayload): Promise<ProfileData> {
  const { data } = await apiClient.patch<ProfileData>('/profile', payload);
  return data;
}

export async function uploadAvatar(file: File): Promise<{ avatar_url: string }> {
  const formData = new FormData();
  formData.append('file', file);
  const { data } = await apiClient.put<{ avatar_url: string }>('/profile/avatar', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return data;
}

export async function deleteAvatar(): Promise<void> {
  await apiClient.delete('/profile/avatar');
}

export async function getMyManager(): Promise<ManagerProfileData | null> {
  const { data } = await apiClient.get<ManagerProfileData | null>('/profile/manager');
  return data;
}
