
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "comments": {
                  Row: {
                    "at_ms": number | null,"author_is_studio": boolean,"author_name": string,"author_user_id": string | null,"body": string | null,"created_at": string,"deleted_at": string | null,"edited_at": string | null,"end_ms": number | null,"id": string,"parent_id": string | null,"resolved_at": string | null,"resolved_by": string | null,"resolved_by_name": string | null,"track_id": string,"version_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "at_ms"?: number | null,"author_is_studio"?: boolean,"author_name": string,"author_user_id"?: string | null,"body"?: string | null,"created_at"?: string,"deleted_at"?: string | null,"edited_at"?: string | null,"end_ms"?: number | null,"id"?: string,"parent_id"?: string | null,"resolved_at"?: string | null,"resolved_by"?: string | null,"resolved_by_name"?: string | null,"track_id": string,"version_id": string
                  }
                  Update: {
                    "at_ms"?: number | null,"author_is_studio"?: boolean,"author_name"?: string,"author_user_id"?: string | null,"body"?: string | null,"created_at"?: string,"deleted_at"?: string | null,"edited_at"?: string | null,"end_ms"?: number | null,"id"?: string,"parent_id"?: string | null,"resolved_at"?: string | null,"resolved_by"?: string | null,"resolved_by_name"?: string | null,"track_id"?: string,"version_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "comments_parent_fkey"
      columns: ["track_id","version_id","parent_id"]
isOneToOne: false
      referencedRelation: "comments"
      referencedColumns: ["track_id","version_id","id"]
    },{
      foreignKeyName: "comments_track_id_fkey"
      columns: ["track_id"]
isOneToOne: false
      referencedRelation: "tracks"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "comments_track_id_version_id_fkey"
      columns: ["track_id","version_id"]
isOneToOne: false
      referencedRelation: "versions"
      referencedColumns: ["track_id","id"]
    }
                  ]
                },"deliveries": {
                  Row: {
                    "id": string,"paid_at": string | null,"paid_marked_by": string | null,"payment": string,"payment_claimed_at": string | null,"payment_claimed_name": string | null,"project_id": string,"released_at": string,"released_by": string,"replaced_by": string | null,"withdrawn_at": string | null,"withdrawn_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "id"?: string,"paid_at"?: string | null,"paid_marked_by"?: string | null,"payment": string,"payment_claimed_at"?: string | null,"payment_claimed_name"?: string | null,"project_id": string,"released_at"?: string,"released_by": string,"replaced_by"?: string | null,"withdrawn_at"?: string | null,"withdrawn_by"?: string | null
                  }
                  Update: {
                    "id"?: string,"paid_at"?: string | null,"paid_marked_by"?: string | null,"payment"?: string,"payment_claimed_at"?: string | null,"payment_claimed_name"?: string | null,"project_id"?: string,"released_at"?: string,"released_by"?: string,"replaced_by"?: string | null,"withdrawn_at"?: string | null,"withdrawn_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "deliveries_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "deliveries_replaced_by_fkey"
      columns: ["replaced_by"]
isOneToOne: false
      referencedRelation: "deliveries"
      referencedColumns: ["id"]
    }
                  ]
                },"delivery_downloads": {
                  Row: {
                    "delivery_id": string,"display_name": string | null,"downloaded_at": string,"id": string,"item_id": string,"project_id": string,"user_id": string | null,"zip_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "delivery_id": string,"display_name"?: string | null,"downloaded_at"?: string,"id"?: string,"item_id": string,"project_id": string,"user_id"?: string | null,"zip_id"?: string | null
                  }
                  Update: {
                    "delivery_id"?: string,"display_name"?: string | null,"downloaded_at"?: string,"id"?: string,"item_id"?: string,"project_id"?: string,"user_id"?: string | null,"zip_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "delivery_downloads_delivery_id_fkey"
      columns: ["delivery_id"]
isOneToOne: false
      referencedRelation: "deliveries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_downloads_item_id_fkey"
      columns: ["item_id"]
isOneToOne: false
      referencedRelation: "delivery_items"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_downloads_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    }
                  ]
                },"delivery_files": {
                  Row: {
                    "created_at": string,"file_name": string,"id": string,"object_key": string,"project_id": string,"removed_at": string | null,"sha256": string,"size_bytes": number,"uploaded_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"file_name": string,"id"?: string,"object_key": string,"project_id": string,"removed_at"?: string | null,"sha256": string,"size_bytes": number,"uploaded_by"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"file_name"?: string,"id"?: string,"object_key"?: string,"project_id"?: string,"removed_at"?: string | null,"sha256"?: string,"size_bytes"?: number,"uploaded_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "delivery_files_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    }
                  ]
                },"delivery_items": {
                  Row: {
                    "approved_file_name": string | null,"approved_sha256": string | null,"approved_version_id": string | null,"approved_version_number": number | null,"delivery_file_id": string | null,"delivery_id": string,"file_name": string,"id": string,"kind": string,"position": number,"project_id": string,"sha256": string | null,"size_bytes": number,"track_id": string | null,"track_title": string | null,"version_id": string | null,"version_name": string | null,"version_number": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "approved_file_name"?: string | null,"approved_sha256"?: string | null,"approved_version_id"?: string | null,"approved_version_number"?: number | null,"delivery_file_id"?: string | null,"delivery_id": string,"file_name": string,"id"?: string,"kind": string,"position": number,"project_id": string,"sha256"?: string | null,"size_bytes": number,"track_id"?: string | null,"track_title"?: string | null,"version_id"?: string | null,"version_name"?: string | null,"version_number"?: number | null
                  }
                  Update: {
                    "approved_file_name"?: string | null,"approved_sha256"?: string | null,"approved_version_id"?: string | null,"approved_version_number"?: number | null,"delivery_file_id"?: string | null,"delivery_id"?: string,"file_name"?: string,"id"?: string,"kind"?: string,"position"?: number,"project_id"?: string,"sha256"?: string | null,"size_bytes"?: number,"track_id"?: string | null,"track_title"?: string | null,"version_id"?: string | null,"version_name"?: string | null,"version_number"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "delivery_items_approved_version_id_fkey"
      columns: ["approved_version_id"]
isOneToOne: false
      referencedRelation: "versions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_items_delivery_file_id_fkey"
      columns: ["delivery_file_id"]
isOneToOne: false
      referencedRelation: "delivery_files"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_items_delivery_id_fkey"
      columns: ["delivery_id"]
isOneToOne: false
      referencedRelation: "deliveries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_items_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_items_track_id_fkey"
      columns: ["track_id"]
isOneToOne: false
      referencedRelation: "tracks"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_items_version_id_fkey"
      columns: ["version_id"]
isOneToOne: false
      referencedRelation: "versions"
      referencedColumns: ["id"]
    }
                  ]
                },"delivery_payments": {
                  Row: {
                    "delivery_id": string,"id": string,"marked_at": string,"marked_by": string,"paid": boolean,"project_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "delivery_id": string,"id"?: string,"marked_at"?: string,"marked_by": string,"paid": boolean,"project_id": string
                  }
                  Update: {
                    "delivery_id"?: string,"id"?: string,"marked_at"?: string,"marked_by"?: string,"paid"?: boolean,"project_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "delivery_payments_delivery_id_fkey"
      columns: ["delivery_id"]
isOneToOne: false
      referencedRelation: "deliveries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delivery_payments_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    }
                  ]
                },"profiles": {
                  Row: {
                    "created_at": string,"display_name": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"display_name": string,"updated_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "created_at"?: string,"display_name"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"project_access": {
                  Row: {
                    "created_at": string,"notify_email": string | null,"notify_since": string | null,"notify_token": string | null,"password_ok_at": string | null,"project_id": string,"role": string,"share_link_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"notify_email"?: string | null,"notify_since"?: string | null,"notify_token"?: string | null,"password_ok_at"?: string | null,"project_id": string,"role"?: string,"share_link_id": string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"notify_email"?: string | null,"notify_since"?: string | null,"notify_token"?: string | null,"password_ok_at"?: string | null,"project_id"?: string,"role"?: string,"share_link_id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "project_access_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "project_access_share_link_id_fkey"
      columns: ["share_link_id"]
isOneToOne: false
      referencedRelation: "share_links"
      referencedColumns: ["id"]
    }
                  ]
                },"project_studio_notes": {
                  Row: {
                    "client_name": string | null,"project_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_name"?: string | null,"project_id": string,"workspace_id": string
                  }
                  Update: {
                    "client_name"?: string | null,"project_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "project_studio_notes_project_id_workspace_id_fkey"
      columns: ["project_id","workspace_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id","workspace_id"]
    }
                  ]
                },"projects": {
                  Row: {
                    "archived_at": string | null,"artist": string | null,"client_access": string,"created_at": string,"created_by": string,"first_shared_at": string | null,"id": string,"payment_required": boolean,"title": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "archived_at"?: string | null,"artist"?: string | null,"client_access"?: string,"created_at"?: string,"created_by"?: string,"first_shared_at"?: string | null,"id"?: string,"payment_required"?: boolean,"title": string,"workspace_id": string
                  }
                  Update: {
                    "archived_at"?: string | null,"artist"?: string | null,"client_access"?: string,"created_at"?: string,"created_by"?: string,"first_shared_at"?: string | null,"id"?: string,"payment_required"?: boolean,"title"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "projects_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"review_actions": {
                  Row: {
                    "action": string,"actor_id": string | null,"created_at": string,"display_name": string,"file_sha256": string | null,"heard_ms": number | null,"id": string,"recorded_by": string | null,"submission_id": string | null,"track_id": string,"version_id": string,"withdraws_action_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_id"?: string | null,"created_at"?: string,"display_name": string,"file_sha256"?: string | null,"heard_ms"?: number | null,"id"?: string,"recorded_by"?: string | null,"submission_id"?: string | null,"track_id": string,"version_id": string,"withdraws_action_id"?: string | null
                  }
                  Update: {
                    "action"?: string,"actor_id"?: string | null,"created_at"?: string,"display_name"?: string,"file_sha256"?: string | null,"heard_ms"?: number | null,"id"?: string,"recorded_by"?: string | null,"submission_id"?: string | null,"track_id"?: string,"version_id"?: string,"withdraws_action_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "review_actions_submission_id_fkey"
      columns: ["submission_id"]
isOneToOne: false
      referencedRelation: "review_submissions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "review_actions_track_id_fkey"
      columns: ["track_id"]
isOneToOne: false
      referencedRelation: "tracks"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "review_actions_track_id_version_id_fkey"
      columns: ["track_id","version_id"]
isOneToOne: false
      referencedRelation: "versions"
      referencedColumns: ["track_id","id"]
    },{
      foreignKeyName: "review_actions_withdraws_action_id_fkey"
      columns: ["withdraws_action_id"]
isOneToOne: true
      referencedRelation: "review_actions"
      referencedColumns: ["id"]
    }
                  ]
                },"review_submissions": {
                  Row: {
                    "actor_id": string | null,"arrived_via": string | null,"created_at": string,"display_name": string,"id": string,"note": string | null,"project_id": string,"recorded_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id"?: string | null,"arrived_via"?: string | null,"created_at"?: string,"display_name": string,"id"?: string,"note"?: string | null,"project_id": string,"recorded_by"?: string | null
                  }
                  Update: {
                    "actor_id"?: string | null,"arrived_via"?: string | null,"created_at"?: string,"display_name"?: string,"id"?: string,"note"?: string | null,"project_id"?: string,"recorded_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "review_submissions_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    }
                  ]
                },"share_link_opens": {
                  Row: {
                    "first_opened_at": string,"last_opened_at": string,"share_link_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "first_opened_at"?: string,"last_opened_at"?: string,"share_link_id": string
                  }
                  Update: {
                    "first_opened_at"?: string,"last_opened_at"?: string,"share_link_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "share_link_opens_share_link_id_fkey"
      columns: ["share_link_id"]
isOneToOne: true
      referencedRelation: "share_links"
      referencedColumns: ["id"]
    }
                  ]
                },"share_links": {
                  Row: {
                    "client_message": string | null,"client_message_from": string | null,"clients_can_comment": boolean,"created_at": string,"created_by": string,"expires_at": string | null,"id": string,"password_set_at": string | null,"project_id": string,"revoked_at": string | null,"token": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_message"?: string | null,"client_message_from"?: string | null,"clients_can_comment"?: boolean,"created_at"?: string,"created_by"?: string,"expires_at"?: string | null,"id"?: string,"password_set_at"?: string | null,"project_id": string,"revoked_at"?: string | null,"token": string
                  }
                  Update: {
                    "client_message"?: string | null,"client_message_from"?: string | null,"clients_can_comment"?: boolean,"created_at"?: string,"created_by"?: string,"expires_at"?: string | null,"id"?: string,"password_set_at"?: string | null,"project_id"?: string,"revoked_at"?: string | null,"token"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "share_links_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    }
                  ]
                },"terms_acceptances": {
                  Row: {
                    "accepted_at": string,"user_id": string,"version": string
                  }
                  ComputedFields: never
                  Insert: {
                    "accepted_at"?: string,"user_id": string,"version": string
                  }
                  Update: {
                    "accepted_at"?: string,"user_id"?: string,"version"?: string
                  }
                  Relationships: [
                    
                  ]
                },"tracks": {
                  Row: {
                    "created_at": string,"created_by": string,"current_version_id": string | null,"id": string,"next_version_number": number,"position": number,"project_id": string,"title": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string,"current_version_id"?: string | null,"id"?: string,"next_version_number"?: number,"position"?: number,"project_id": string,"title": string,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string,"current_version_id"?: string | null,"id"?: string,"next_version_number"?: number,"position"?: number,"project_id"?: string,"title"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "tracks_current_version_fkey"
      columns: ["id","current_version_id"]
isOneToOne: false
      referencedRelation: "versions"
      referencedColumns: ["track_id","id"]
    },{
      foreignKeyName: "tracks_project_fkey"
      columns: ["project_id","workspace_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id","workspace_id"]
    },{
      foreignKeyName: "tracks_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"version_plays": {
                  Row: {
                    "first_played_at": string,"heard_ms": number,"last_played_at": string,"user_id": string,"version_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "first_played_at"?: string,"heard_ms": number,"last_played_at"?: string,"user_id": string,"version_id": string
                  }
                  Update: {
                    "first_played_at"?: string,"heard_ms"?: number,"last_played_at"?: string,"user_id"?: string,"version_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "version_plays_version_id_fkey"
      columns: ["version_id"]
isOneToOne: false
      referencedRelation: "versions"
      referencedColumns: ["id"]
    }
                  ]
                },"versions": {
                  Row: {
                    "bit_rate_kbps": number | null,"channels": number | null,"created_at": string,"created_by": string,"delivers_for_version_id": string | null,"dr": number | null,"duration_ms": number | null,"id": string,"integrated_lufs": number | null,"loudness": (number)[] | null,"loudness_range_lu": number | null,"mime_type": string,"name": string,"object_key": string,"original_filename": string,"pcm_md5": string | null,"peaks": (number)[] | null,"playback_clipped_samples": number | null,"playback_kind": string | null,"playback_object_key": string | null,"playback_sha256": string | null,"playback_size_bytes": number | null,"position": number,"preview_object_key": string | null,"preview_sha256": string | null,"preview_size_bytes": number | null,"sample_peak_dbfs": number | null,"sample_rate": number | null,"sha256": string | null,"short_term_max_lufs": number | null,"size_bytes": number,"source_bits": number | null,"source_sample_format": string | null,"track_id": string,"true_peak_dbtp": number | null,"version_number": number
                  }
                  ComputedFields: never
                  Insert: {
                    "bit_rate_kbps"?: number | null,"channels"?: number | null,"created_at"?: string,"created_by"?: string,"delivers_for_version_id"?: string | null,"dr"?: number | null,"duration_ms"?: number | null,"id"?: string,"integrated_lufs"?: number | null,"loudness"?: (number)[] | null,"loudness_range_lu"?: number | null,"mime_type": string,"name"?: string,"object_key": string,"original_filename": string,"pcm_md5"?: string | null,"peaks"?: (number)[] | null,"playback_clipped_samples"?: number | null,"playback_kind"?: string | null,"playback_object_key"?: string | null,"playback_sha256"?: string | null,"playback_size_bytes"?: number | null,"position"?: number,"preview_object_key"?: string | null,"preview_sha256"?: string | null,"preview_size_bytes"?: number | null,"sample_peak_dbfs"?: number | null,"sample_rate"?: number | null,"sha256"?: string | null,"short_term_max_lufs"?: number | null,"size_bytes": number,"source_bits"?: number | null,"source_sample_format"?: string | null,"track_id": string,"true_peak_dbtp"?: number | null,"version_number"?: number
                  }
                  Update: {
                    "bit_rate_kbps"?: number | null,"channels"?: number | null,"created_at"?: string,"created_by"?: string,"delivers_for_version_id"?: string | null,"dr"?: number | null,"duration_ms"?: number | null,"id"?: string,"integrated_lufs"?: number | null,"loudness"?: (number)[] | null,"loudness_range_lu"?: number | null,"mime_type"?: string,"name"?: string,"object_key"?: string,"original_filename"?: string,"pcm_md5"?: string | null,"peaks"?: (number)[] | null,"playback_clipped_samples"?: number | null,"playback_kind"?: string | null,"playback_object_key"?: string | null,"playback_sha256"?: string | null,"playback_size_bytes"?: number | null,"position"?: number,"preview_object_key"?: string | null,"preview_sha256"?: string | null,"preview_size_bytes"?: number | null,"sample_peak_dbfs"?: number | null,"sample_rate"?: number | null,"sha256"?: string | null,"short_term_max_lufs"?: number | null,"size_bytes"?: number,"source_bits"?: number | null,"source_sample_format"?: string | null,"track_id"?: string,"true_peak_dbtp"?: number | null,"version_number"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "versions_delivers_for_fkey"
      columns: ["track_id","delivers_for_version_id"]
isOneToOne: false
      referencedRelation: "versions"
      referencedColumns: ["track_id","id"]
    },{
      foreignKeyName: "versions_track_id_fkey"
      columns: ["track_id"]
isOneToOne: false
      referencedRelation: "tracks"
      referencedColumns: ["id"]
    }
                  ]
                },"workspace_members": {
                  Row: {
                    "created_at": string,"role": string,"user_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"role"?: string,"user_id": string,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"role"?: string,"user_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "workspace_members_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"workspaces": {
                  Row: {
                    "created_at": string,"id": string,"name": string | null,"storage_limit_bytes": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"name"?: string | null,"storage_limit_bytes"?: number
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"name"?: string | null,"storage_limit_bytes"?: number
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "accept_terms":
{ Args: { "p_version": string }; Returns: undefined
                           },
"add_delivery_file":
{ Args: { "p_file_name": string,"p_object_key": string,"p_project_id": string,"p_sha256": string,"p_size": number }; Returns: {
              "file_id": string,"replaced_key": string
            }[]
                           },
"audio_claim_job":
{ Args: { "p_key": string }; Returns: Json
                           },
"audio_claim_storage":
{ Args: { "p_key": string,"p_limit"?: number }; Returns: Json
                           },
"audio_fail_job":
{ Args: { "p_claim_id": string,"p_error": string,"p_final"?: boolean,"p_job_id": string,"p_key": string,"p_too_long"?: boolean }; Returns: undefined
                           },
"audio_finish_preview":
{ Args: { "p_claim_id": string,"p_input_bytes"?: number,"p_job_id": string,"p_key": string,"p_sha256": string,"p_size": number }; Returns: string
                           },
"audio_storage_gone":
{ Args: { "p_claim_id": string,"p_key": string,"p_object_key": string }; Returns: string
                           },
"cancel_upload":
{ Args: { "p_keys": (string)[] }; Returns: undefined
                           },
"claim_delivery_paid":
{ Args: { "p_delivery_id": string }; Returns: undefined
                           },
"clear_payment_claim":
{ Args: { "p_delivery_id": string }; Returns: undefined
                           },
"client_delivery":
{ Args: { "p_project_id": string }; Returns: {
              "delivery_id": string,"file_name": string,"is_approved_file": boolean,"item_id": string,"item_position": number,"kind": string,"payment_claimed_at": string,"released_at": string,"size_bytes": number,"state": string,"title": string,"version_id": string,"withdrawn_at": string
            }[]
                           },
"count_sign_in_email":
{ Args: { "p_email": string,"p_key": string,"p_user_id": string }; Returns: string
                           },
"delete_client_account":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"delete_comment":
{ Args: { "comment_id": string }; Returns: {
              "at_ms": number | null,
"author_is_studio": boolean,
"author_name": string,
"author_user_id": string | null,
"body": string | null,
"created_at": string,
"deleted_at": string | null,
"edited_at": string | null,
"end_ms": number | null,
"id": string,
"parent_id": string | null,
"resolved_at": string | null,
"resolved_by": string | null,
"resolved_by_name": string | null,
"track_id": string,
"version_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "comments"
        isOneToOne: true
        isSetofReturn: false
      } },
"delete_version":
{ Args: { "version_id": string }; Returns: Json
                           },
"delivery_item_for_version":
{ Args: { "p_version_id": string }; Returns: string
                           },
"download_delivery_item":
{ Args: { "p_item_id": string,"p_zip_id"?: string }; Returns: {
              "file_name": string,"object_key": string
            }[]
                           },
"edit_comment":
{ Args: { "comment_id": string,"new_body": string }; Returns: {
              "at_ms": number | null,
"author_is_studio": boolean,
"author_name": string,
"author_user_id": string | null,
"body": string | null,
"created_at": string,
"deleted_at": string | null,
"edited_at": string | null,
"end_ms": number | null,
"id": string,
"parent_id": string | null,
"resolved_at": string | null,
"resolved_by": string | null,
"resolved_by_name": string | null,
"track_id": string,
"version_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "comments"
        isOneToOne: true
        isSetofReturn: false
      } },
"email_claim_batch":
{ Args: { "p_key": string,"p_limit"?: number }; Returns: Json
                           },
"email_mark_failed":
{ Args: { "p_claim_id": string,"p_error": string,"p_ids": (string)[],"p_key": string,"p_send_id": string }; Returns: undefined
                           },
"email_mark_sent":
{ Args: { "p_claim_id": string,"p_ids": (string)[],"p_key": string }; Returns: undefined
                           },
"email_release":
{ Args: { "p_claim_id": string,"p_ids": (string)[],"p_key": string,"p_send_id": string }; Returns: undefined
                           },
"finish_guest_handoff":
{ Args: { "p_secret": string }; Returns: boolean
                           },
"invite_user":
{ Args: { "email": string }; Returns: undefined
                           },
"mark_delivery_paid":
{ Args: { "p_delivery_id": string,"p_paid": boolean }; Returns: undefined
                           },
"mark_delivery_render":
{ Args: { "p_for_version_id": string,"p_version_id": string }; Returns: undefined
                           },
"my_link_state":
{ Args: { "p_project_id": string }; Returns: string
                           },
"project_approval_record":
{ Args: { "p_project_id": string }; Returns: {
              "action": string,"action_id": string,"created_at": string,"display_name": string,"file_sha256": string,"note": string,"recorder": string,"submission_id": string,"track_id": string,"unplayed": boolean,"version_number": number,"withdrawn_at": string,"withdrawn_by": string
            }[]
                           },
"project_plays":
{ Args: { "p_project_id": string }; Returns: {
              "plays": Json,"version_id": string
            }[]
                           },
"project_progress":
{ Args: { "p_archived": boolean,"p_workspace_id": string }; Returns: {
              "approved": number,"changes": number,"project_id": string,"reviewable": number,"updated_at": string
            }[]
                           },
"project_review_status":
{ Args: { "p_project_id": string }; Returns: {
              "also_approved": (string)[],"approved_by": string,"approved_recorder": string,"approved_version_number": number,"current_version_id": string,"current_version_number": number,"live_approvals": Json,"my_approval_id": string,"my_last_verdict": string,"my_last_verdict_at": string,"my_last_version_number": number,"my_verdict": string,"my_verdict_at": string,"requested_by": (string)[],"requests": Json,"track_id": string,"withdrawn": Json
            }[]
                           },
"project_studio_name":
{ Args: { "p_project_id": string }; Returns: string
                           },
"record_link_open":
{ Args: { "p_project_id": string }; Returns: undefined
                           },
"record_review_for_client":
{ Args: { "p_arrived_via": string,"p_client_name": string,"p_note": string,"p_project_id": string,"p_verdicts": Json }; Returns: string
                           },
"record_version_play":
{ Args: { "p_heard_ms": number,"p_version_id": string }; Returns: undefined
                           },
"redeem_share_link":
{ Args: { "link_password"?: string,"link_token": string }; Returns: Json
                           },
"release_delivery":
{ Args: { "p_payment": string,"p_project_id": string,"p_versions": Json }; Returns: string
                           },
"remove_delivery_file":
{ Args: { "p_file_id": string }; Returns: string
                           },
"remove_version_email":
{ Args: { "p_project_id": string,"p_user_id": string }; Returns: boolean
                           },
"reopen_comment":
{ Args: { "comment_id": string }; Returns: {
              "at_ms": number | null,
"author_is_studio": boolean,
"author_name": string,
"author_user_id": string | null,
"body": string | null,
"created_at": string,
"deleted_at": string | null,
"edited_at": string | null,
"end_ms": number | null,
"id": string,
"parent_id": string | null,
"resolved_at": string | null,
"resolved_by": string | null,
"resolved_by_name": string | null,
"track_id": string,
"version_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "comments"
        isOneToOne: true
        isSetofReturn: false
      } },
"reorder_tracks":
{ Args: { "project_id": string,"track_ids": (string)[] }; Returns: undefined
                           },
"reorder_versions":
{ Args: { "track_id": string,"version_ids": (string)[] }; Returns: undefined
                           },
"reserve_storage":
{ Args: { "p_items": Json }; Returns: undefined
                           },
"resolve_comment":
{ Args: { "comment_id": string }; Returns: {
              "at_ms": number | null,
"author_is_studio": boolean,
"author_name": string,
"author_user_id": string | null,
"body": string | null,
"created_at": string,
"deleted_at": string | null,
"edited_at": string | null,
"end_ms": number | null,
"id": string,
"parent_id": string | null,
"resolved_at": string | null,
"resolved_by": string | null,
"resolved_by_name": string | null,
"track_id": string,
"version_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "comments"
        isOneToOne: true
        isSetofReturn: false
      } },
"resolve_version_comments":
{ Args: { "p_version_id": string }; Returns: number
                           },
"retry_preview":
{ Args: { "p_version_id": string }; Returns: undefined
                           },
"review_link_settings":
{ Args: { "p_project_id": string }; Returns: {
              "client_message": string,"client_message_from": string,"clients_can_comment": boolean,"expires_at": string
            }[]
                           },
"set_client_access":
{ Args: { "p_access": string,"p_payment_required": boolean,"p_project_id": string }; Returns: undefined
                           },
"set_link_password":
{ Args: { "p_link_id": string,"p_password": string }; Returns: string
                           },
"set_version_email":
{ Args: { "p_email": string,"p_project_id": string }; Returns: string
                           },
"share_link_granted_project":
{ Args: { "link_token": string }; Returns: string
                           },
"share_link_project":
{ Args: { "link_token": string }; Returns: {
              "artist": string,"title": string
            }[]
                           },
"share_link_state":
{ Args: { "link_token": string }; Returns: {
              "expires_at": string,"state": string
            }[]
                           },
"share_link_studio_name":
{ Args: { "link_token": string }; Returns: string
                           },
"start_guest_handoff":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"submit_review":
{ Args: { "p_display_name": string,"p_note": string,"p_project_id": string,"p_verdicts": Json }; Returns: string
                           },
"take_removed_delivery_files":
{ Args: { "p_project_id": string }; Returns: string[]
                           },
"unsubscribe_version_email":
{ Args: { "p_token": string }; Returns: boolean
                           },
"version_audio":
{ Args: { "p_version_ids": (string)[] }; Returns: {
              "can_download": boolean,"download_key": string,"object_key": string,"source": string,"version_id": string
            }[]
                           },
"version_email_by_token":
{ Args: { "p_token": string }; Returns: {
              "email": string,"project_title": string
            }[]
                           },
"version_email_status":
{ Args: { "p_project_id": string }; Returns: {
              "at_cap": boolean,"email": string
            }[]
                           },
"version_preview_states":
{ Args: { "p_version_ids": (string)[] }; Returns: {
              "state": string,"version_id": string
            }[]
                           },
"withdraw_approval":
{ Args: { "p_action_id": string }; Returns: string
                           },
"withdraw_delivery":
{ Args: { "p_delivery_id": string }; Returns: undefined
                           },
"workspace_storage":
{ Args: { "p_workspace_id": string }; Returns: {
              "held_bytes": number,"limit_bytes": number,"pending_delete_bytes": number,"used_bytes": number
            }[]
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {
            
          }
        }
} as const
