// Single place the Edge Functions pin their dependencies, so a version bump is
// one edit rather than six.
export { createClient } from 'jsr:@supabase/supabase-js@2';
export type { SupabaseClient } from 'jsr:@supabase/supabase-js@2';
export { z } from 'https://deno.land/x/zod@v3.23.8/mod.ts';
