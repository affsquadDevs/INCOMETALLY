import { defineConfig } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';

export default defineConfig([
  ...nextVitals,
  {
    files: ['src/components/SalaryCalculator.tsx', 'src/components/TypewriterText.tsx'],
    rules: { 'react-hooks/set-state-in-effect': 'warn' },
  },
]);
