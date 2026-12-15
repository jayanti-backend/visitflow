import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, errorMessage } from '../lib/api';
import { Button, ErrorText, Field, Input } from '../ui';

const DEV_USERS = [
  ['security@dev.local', 'Security'],
  ['ta@dev.local', 'TA / HR'],
  ['interviewer@dev.local', 'Interviewer'],
  ['admin@dev.local', 'Admin'],
] as const;

export function LoginPage() {
  const params = new URLSearchParams(window.location.search);
  const returnTo = params.get('returnTo') ?? '/';
  const ssoError = params.get('error');
  const methods = useQuery({ queryKey: ['auth-methods'], queryFn: () => api.get<{ sso: boolean; dev: boolean }>('/auth/methods') });
  const [email, setEmail] = useState('');
  const dev = useMutation({
    mutationFn: (e: string) => api.post('/auth/dev-login', { email: e }),
    onSuccess: () => {
      window.location.href = returnTo.startsWith('/') && !returnTo.startsWith('//') ? returnTo : '/';
    },
  });

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-brand-50 to-slate-100 p-4">
      <div className="w-full max-w-sm rounded-2xl bg-white p-8 shadow-lg">
        <div className="mb-6 flex items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-brand-600 font-bold text-white">VF</div>
          <div>
            <div className="text-lg font-semibold">VisitFlow</div>
            <div className="text-sm text-slate-500">Interview & visitor management</div>
          </div>
        </div>
        <ErrorText>{ssoError}</ErrorText>
        {methods.data?.sso && (
          <a href={api.url('/auth/login', { returnTo })} className="mt-3 flex w-full items-center justify-center rounded-lg bg-brand-600 px-4 py-2.5 font-medium text-white hover:bg-brand-700">
            Sign in with company account
          </a>
        )}
        {methods.data?.dev && (
          <div className="mt-6 space-y-3 border-t border-slate-100 pt-5">
            <div className="text-xs font-semibold tracking-wide text-amber-700 uppercase">Development sign-in</div>
            <div className="grid grid-cols-2 gap-2">
              {DEV_USERS.map(([e, label]) => (
                <Button key={e} variant="secondary" onClick={() => dev.mutate(e)} loading={dev.isPending && dev.variables === e}>
                  {label}
                </Button>
              ))}
            </div>
            <form
              className="space-y-2"
              onSubmit={(ev) => {
                ev.preventDefault();
                dev.mutate(email);
              }}
            >
              <Field label="Or any provisioned email">{(id) => <Input id={id} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" />}</Field>
              <Button type="submit" className="w-full" variant="secondary" disabled={!email}>
                Sign in
              </Button>
            </form>
            <ErrorText>{dev.error ? errorMessage(dev.error) : null}</ErrorText>
          </div>
        )}
        {methods.data && !methods.data.sso && !methods.data.dev && <ErrorText>No sign-in method is configured. Contact your administrator.</ErrorText>}
      </div>
    </div>
  );
}
