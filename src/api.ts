 import { agentsApi } from './api/agents';
 import { authApi } from './api/auth';
 import { translateDiagnosis } from './api/diagnosis';
 import { healthApi } from './api/health';
 import { incidentsApi } from './api/incidents';
 import { logsApi } from './api/logs';
 import { monitorsApi } from './api/monitors';
 import { reportsApi } from './api/reports';

 export const api = {
   ...agentsApi,
   ...authApi,
   translateDiagnosis,
   ...healthApi,
   ...monitorsApi,
   ...incidentsApi,
   ...logsApi,
   ...reportsApi,
 };
