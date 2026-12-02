'use client';

import dynamic from 'next/dynamic';
import CalculatorSkeleton from './CalculatorSkeleton';

const LazySalaryCalculator = dynamic(() => import('./SalaryCalculator'), {
  loading: () => <CalculatorSkeleton />,
  ssr: false,
});

export default LazySalaryCalculator;
