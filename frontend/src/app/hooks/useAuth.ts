import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router';
import {
  forgotPasswordApi,
  getMeApi,
  updateProfileApi,
  loginApi,
  logoutApi,
  resetPasswordApi,
  type LoginPayload,
} from '@/app/api/auth';
import { useAuthStore } from '@/app/store/authStore';

export function useLogin() {
  const { state } = useLocation();
  const login = useAuthStore((s) => s.login);
  const navigate = useNavigate();

  return useMutation({
    mutationFn: (payload: LoginPayload) => loginApi(payload),
    onSuccess: (data) => {
      login(
        {
          id: data.user.id,
          email: data.user.email,
          role: data.user.role,
          can_verify_clients: data.user.can_verify_clients,
        },
        data.access_token,
      );
      const isAdmin = data.user.role === 'admin' || data.user.role === 'super_admin';
      const target =
        data.user.role === 'agent' ? '/agent' : isAdmin ? '/admin' : '/dashboard';
      const newsPath = state?.newsPath;
      const toNews = data.user.role === 'partner' && typeof newsPath === 'string'
        && /^\/dashboard\/news\/[a-f\d-]{36}$/.test(newsPath);
      const team = state?.teamPath;
      const resume = isAdmin && typeof team === 'string' && /^\/admin\/((chat\/)?team|chat\/clients)(\?[^#]*)?$/.test(team);
      navigate(resume ? team : toNews ? newsPath : target);
    },
  });
}

export function useLogout() {
  const logout = useAuthStore((s) => s.logout);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () => logoutApi(),
    onSettled: () => {
      logout();
      queryClient.clear();
      navigate('/login');
    },
  });
}

export function useMe() {
  const accessToken = useAuthStore((s) => s.accessToken);

  return useQuery({
    queryKey: ['auth', 'me'],
    queryFn: getMeApi,
    enabled: !!accessToken,
    staleTime: 5 * 60_000,
  });
}

export function useUpdateProfile() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (fullName: string) => updateProfileApi({ full_name: fullName }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
    },
  });
}

export function useForgotPassword() {
  return useMutation({
    mutationFn: (email: string) => forgotPasswordApi(email),
  });
}

export function useResetPassword() {
  return useMutation({
    mutationFn: ({ token, password }: { token: string; password: string }) =>
      resetPasswordApi(token, password),
  });
}
