/** The wire shape of an ingestion rule, and the enums it carries. */
export type NativeExtraction = 'first' | 'skip';
export type FileDelivery = 'base64' | 'download_url';

export type MappedIngestionRule = {
  id: string;
  srn: string;
  project_id: string;
  content_type_glob: string;
  tool_id: string | null;
  agent_id: string | null;
  action: string | null;
  preset_parameters: object | null;
  native_extraction: string;
  file_delivery: string;
  chunk_strategy: string | null;
  chunk_size: number | null;
  chunk_overlap: number | null;
  metadata?: object;
  policy_ids: string[];
  created_at: Date;
  updated_at: Date;
};
