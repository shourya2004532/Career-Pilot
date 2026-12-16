import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useLocation, useNavigate } from 'react-router';
import { z } from 'zod';
import { api } from '@/api/client';
import { errorText } from '@/api/hooks';
import { Field } from '@/components/field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

const schema = z.object({ email: z.email('Enter your email address'), password: z.string().min(1, 'Enter your password') });

export function LoginPage() {
  const navigate = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from;
  const client = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm({ resolver: zodResolver(schema), defaultValues: { email: '', password: '' } });
  const submit = handleSubmit(async (values) => {
    setError(null);
    try {
      await api.post('/auth/login', values);
      client.clear();
      // Only paths inside the app are followed.
      void navigate(from?.startsWith('/') && !from.startsWith('//') ? from : '/', { replace: true });
    } catch (e) {
      setError(errorText(e));
    }
  });
  return (
    <main className="grid min-h-dvh place-items-center bg-deep p-4">
      <div className="strip w-full max-w-md" style={{ '--holder': '#f7e6b0' } as React.CSSProperties}>
        <form className="w-full space-y-4 p-6 sm:p-8" onSubmit={(e) => void submit(e)} noValidate>
          <h1>CareerPilot</h1>
          {error && <p role="alert" className="rounded-md bg-destructive-soft px-3 py-2 text-destructive">{error}</p>}
          <Field label="Email" error={errors.email?.message}><Input type="email" autoComplete="username" autoFocus {...register('email')} /></Field>
          <Field label="Password" error={errors.password?.message}><Input type="password" autoComplete="current-password" {...register('password')} /></Field>
          <Button type="submit" className="w-full" busy={isSubmitting}>Log in</Button>
          <details className="text-sm text-muted-foreground">
            <summary className="w-fit underline underline-offset-3">Forgot your password?</summary>
            <p className="mt-2">Reset it on the server: open the Render shell of the backend and run <code className="rounded-sm bg-muted px-1">npm run admin -w backend -- reset-password</code>.</p>
          </details>
        </form>
      </div>
    </main>
  );
}
