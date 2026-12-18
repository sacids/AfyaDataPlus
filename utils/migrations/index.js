import migration001 from "./001_initial_schema";
import migration002 from "./002_add_submitted_at_formData"; 
import migration003 from "./003_add_project_files";
import migration004 from "./004_sync_and_perf_indexes";
import migration005 from "./005_rename_form_data_parent_uuid_to_parent_id"
import migration006 from "./006_add_instance_logs"

export const migrations = [
    migration001,
    migration002,
    migration003,
    migration004,
    migration005,
    migration006,
];