import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { ErrorBoundary } from 'react-error-boundary';

import { ErrorFallback } from '@/components/global/errorFallback';
import { Toaster } from '@/components/ui/sonner';
import { reportError } from '@/lib/errorReporting';
import { queryClient } from '@/lib/queryClient';
import { router } from '@/routes';

export function App() {
  return (
    <ErrorBoundary
      // O `onError` reporta: a tela pode dizer que a equipe foi notificada.
      fallbackRender={(props) => <ErrorFallback {...props} reported />}
      onError={(error) => {
        reportError(error);
      }}
    >
      <QueryClientProvider client={queryClient}>
        <Toaster />
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ErrorBoundary>
  );
}

export default App;
