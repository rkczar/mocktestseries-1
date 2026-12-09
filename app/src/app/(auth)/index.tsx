import { Redirect } from 'expo-router';

import { ONBOARDING_DONE } from '@/features/auth/onboarding-flag';
import { storage } from '@/lib/storage';

export default function AuthIndex() {
  return <Redirect href={storage.getBoolean(ONBOARDING_DONE) ? '/login' : '/onboarding'} />;
}
