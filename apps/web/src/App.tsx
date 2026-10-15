import { useEffect, useState } from 'react';
import { type ApiStatus, fetchApiStatus } from './api';

export function App() {
  const [apiStatus, setApiStatus] = useState<ApiStatus | 'checking'>('checking');

  useEffect(() => {
    void fetchApiStatus().then(setApiStatus);
  }, []);

  return (
    <main>
      <h1>Project Budgets</h1>
      <p>API: {apiStatus}</p>
    </main>
  );
}
