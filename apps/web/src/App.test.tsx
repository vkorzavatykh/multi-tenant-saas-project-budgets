import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { App } from './App';

describe('App', () => {
  it('renders the product name and checks the API', () => {
    const html = renderToString(<App />);

    expect(html).toContain('Project Budgets');
    expect(html).toContain('checking');
  });
});
