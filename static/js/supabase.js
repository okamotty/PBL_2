import { createClient } from '@supabase/supabase-js';

// SupabaseのURLとAPIキー
const supabaseUrl = 'https://darwgrzccjvkdpwvwpoe.supabase.co';
const supabaseKey = 'sb_publishable_VaBGVrxXv5-_XI3X3mAdWg_V7k6m2FW';

// Supabaseクライアントを作成
export const supabase = createClient(
    supabaseUrl,
    supabaseKey
);