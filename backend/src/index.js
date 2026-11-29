import dotenv from 'dotenv';
import { supabase } from './supabase.js';
import { createApp } from './app.js';

dotenv.config();

const app = createApp({ supabaseClient: supabase });
const PORT = process.env.PORT || 4000;

app.listen(PORT, () => {
  console.log(`Servidor SuminiApp corriendo en el puerto ${PORT}`);
});
