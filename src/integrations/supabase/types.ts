export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      admin_audit_log: {
        Row: {
          action: string
          admin_user_id: string | null
          created_at: string
          details: Json | null
          id: string
          target_id: string | null
          target_table: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          admin_user_id?: string | null
          created_at?: string
          details?: Json | null
          id?: string
          target_id?: string | null
          target_table?: string | null
        }
        Update: {
          action?: string
          admin_user_id?: string | null
          created_at?: string
          details?: Json | null
          id?: string
          target_id?: string | null
          target_table?: string | null
        }
        Relationships: []
      }
      appointments: {
        Row: {
          amount: number
          appointment_type: string
          chief_complaint: string | null
          completed_at: string | null
          created_at: string
          date: string
          doctor_id: string
          gateway_order_id: string | null
          gateway_payment_id: string | null
          gateway_signature: string | null
          id: string
          meeting_link: string | null
          meeting_provider: string | null
          meeting_status: string | null
          notes: string | null
          paid_at: string | null
          patient_age: number | null
          patient_email: string | null
          patient_gender: string | null
          patient_id: string | null
          patient_name: string
          patient_phone: string
          patient_weight: number | null
          payment_gateway: string | null
          payment_method: string | null
          payment_reference: string | null
          payment_status: Database["public"]["Enums"]["payment_status"]
          practitioner_id: string
          priority: number
          priority_reason: string | null
          queue_number: number | null
          reschedule_count: number
          service_name: string
          serving_started_at: string | null
          skipped_at: string | null
          sort_time: string
          status: Database["public"]["Enums"]["appointment_status"]
          time_slot: string | null
          token_number: string | null
          updated_at: string
          visit_counted: boolean
          zoom_join_url: string | null
          zoom_meeting_id: string | null
          zoom_start_url: string | null
        }
        ComputedFields: never
        Insert: {
          amount?: number
          appointment_type?: string
          chief_complaint?: string | null
          completed_at?: string | null
          created_at?: string
          date: string
          doctor_id: string
          gateway_order_id?: string | null
          gateway_payment_id?: string | null
          gateway_signature?: string | null
          id?: string
          meeting_link?: string | null
          meeting_provider?: string | null
          meeting_status?: string | null
          notes?: string | null
          paid_at?: string | null
          patient_age?: number | null
          patient_email?: string | null
          patient_gender?: string | null
          patient_id?: string | null
          patient_name: string
          patient_phone: string
          patient_weight?: number | null
          payment_gateway?: string | null
          payment_method?: string | null
          payment_reference?: string | null
          payment_status?: Database["public"]["Enums"]["payment_status"]
          practitioner_id?: string
          priority?: number
          priority_reason?: string | null
          queue_number?: number | null
          reschedule_count?: number
          service_name: string
          serving_started_at?: string | null
          skipped_at?: string | null
          sort_time: string
          status?: Database["public"]["Enums"]["appointment_status"]
          time_slot?: string | null
          token_number?: string | null
          updated_at?: string
          visit_counted?: boolean
          zoom_join_url?: string | null
          zoom_meeting_id?: string | null
          zoom_start_url?: string | null
        }
        Update: {
          amount?: number
          appointment_type?: string
          chief_complaint?: string | null
          completed_at?: string | null
          created_at?: string
          date?: string
          doctor_id?: string
          gateway_order_id?: string | null
          gateway_payment_id?: string | null
          gateway_signature?: string | null
          id?: string
          meeting_link?: string | null
          meeting_provider?: string | null
          meeting_status?: string | null
          notes?: string | null
          paid_at?: string | null
          patient_age?: number | null
          patient_email?: string | null
          patient_gender?: string | null
          patient_id?: string | null
          patient_name?: string
          patient_phone?: string
          patient_weight?: number | null
          payment_gateway?: string | null
          payment_method?: string | null
          payment_reference?: string | null
          payment_status?: Database["public"]["Enums"]["payment_status"]
          practitioner_id?: string
          priority?: number
          priority_reason?: string | null
          queue_number?: number | null
          reschedule_count?: number
          service_name?: string
          serving_started_at?: string | null
          skipped_at?: string | null
          sort_time?: string
          status?: Database["public"]["Enums"]["appointment_status"]
          time_slot?: string | null
          token_number?: string | null
          updated_at?: string
          visit_counted?: boolean
          zoom_join_url?: string | null
          zoom_meeting_id?: string | null
          zoom_start_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "appointments_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointments_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointments_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients_with_doctors"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointments_practitioner_fk"
            columns: ["practitioner_id", "doctor_id"]
            isOneToOne: false
            referencedRelation: "practitioners"
            referencedColumns: ["id", "doctor_id"]
          },
        ]
      }
      blog_posts: {
        Row: {
          ai_assisted: boolean
          category: string | null
          content: string | null
          content_length: number | null
          created_at: string
          doctor_id: string
          excerpt: string | null
          featured_image_url: string | null
          hub_hidden: boolean
          id: string
          is_published: boolean
          practitioner_id: string | null
          published_at: string | null
          slug: string | null
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          ai_assisted?: boolean
          category?: string | null
          content?: string | null
          content_length?: never
          created_at?: string
          doctor_id: string
          excerpt?: string | null
          featured_image_url?: string | null
          hub_hidden?: boolean
          id?: string
          is_published?: boolean
          practitioner_id?: string | null
          published_at?: string | null
          slug?: string | null
          title: string
          updated_at?: string
        }
        Update: {
          ai_assisted?: boolean
          category?: string | null
          content?: string | null
          content_length?: never
          created_at?: string
          doctor_id?: string
          excerpt?: string | null
          featured_image_url?: string | null
          hub_hidden?: boolean
          id?: string
          is_published?: boolean
          practitioner_id?: string | null
          published_at?: string | null
          slug?: string | null
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "blog_posts_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "blog_posts_practitioner_id_fkey"
            columns: ["practitioner_id"]
            isOneToOne: false
            referencedRelation: "practitioners"
            referencedColumns: ["id"]
          },
        ]
      }
      clinic_doctor_seats: {
        Row: {
          doctor_id: string
          extra_seats: number
          max_doctors_override: number | null
          reason: string | null
          set_at: string
          set_by: string | null
        }
        ComputedFields: never
        Insert: {
          doctor_id: string
          extra_seats?: number
          max_doctors_override?: number | null
          reason?: string | null
          set_at?: string
          set_by?: string | null
        }
        Update: {
          doctor_id?: string
          extra_seats?: number
          max_doctors_override?: number | null
          reason?: string | null
          set_at?: string
          set_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "clinic_doctor_seats_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      clinic_seat_periods: {
        Row: {
          created_at: string
          doctor_id: string
          ends_at: string
          id: string
          payment_id: string | null
          quantity: number
          starts_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          doctor_id: string
          ends_at: string
          id?: string
          payment_id?: string | null
          quantity: number
          starts_at: string
        }
        Update: {
          created_at?: string
          doctor_id?: string
          ends_at?: string
          id?: string
          payment_id?: string | null
          quantity?: number
          starts_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "clinic_seat_periods_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "clinic_seat_periods_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: true
            referencedRelation: "plan_upgrade_payments"
            referencedColumns: ["id"]
          },
        ]
      }
      clinical_access_log: {
        Row: {
          created_at: string
          doctor_id: string
          id: string
          patient_id: string
          viewer_user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          doctor_id: string
          id?: string
          patient_id: string
          viewer_user_id: string
        }
        Update: {
          created_at?: string
          doctor_id?: string
          id?: string
          patient_id?: string
          viewer_user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "clinical_access_log_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      code_attempts: {
        Row: {
          at: string
          id: number
          kind: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          at?: string
          id?: number
          kind: string
          user_id: string
        }
        Update: {
          at?: string
          id?: number
          kind?: string
          user_id?: string
        }
        Relationships: []
      }
      custom_plan_social_marketing: {
        Row: {
          access_confirmed: boolean
          activated_at: string | null
          activated_by: string | null
          ad_spend_monthly: number | null
          agreed: boolean
          agreed_on: string | null
          agreement_ref: string | null
          approval_process: string | null
          calendar_included: boolean
          community_management: boolean
          created_at: string
          creative_included: boolean
          doctor_id: string
          ended_at: string | null
          monthly_fee: number | null
          notes: string | null
          paid_ads: boolean
          platforms: string[]
          post_types: string[]
          posts_per_month: number | null
          publishing_by: string | null
          reporting_frequency: string | null
          status: string
          updated_at: string
          social_marketing_missing: string[] | null
        }
        ComputedFields: "social_marketing_missing"
        Insert: {
          access_confirmed?: boolean
          activated_at?: string | null
          activated_by?: string | null
          ad_spend_monthly?: number | null
          agreed?: boolean
          agreed_on?: string | null
          agreement_ref?: string | null
          approval_process?: string | null
          calendar_included?: boolean
          community_management?: boolean
          created_at?: string
          creative_included?: boolean
          doctor_id: string
          ended_at?: string | null
          monthly_fee?: number | null
          notes?: string | null
          paid_ads?: boolean
          platforms?: string[]
          post_types?: string[]
          posts_per_month?: number | null
          publishing_by?: string | null
          reporting_frequency?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          access_confirmed?: boolean
          activated_at?: string | null
          activated_by?: string | null
          ad_spend_monthly?: number | null
          agreed?: boolean
          agreed_on?: string | null
          agreement_ref?: string | null
          approval_process?: string | null
          calendar_included?: boolean
          community_management?: boolean
          created_at?: string
          creative_included?: boolean
          doctor_id?: string
          ended_at?: string | null
          monthly_fee?: number | null
          notes?: string | null
          paid_ads?: boolean
          platforms?: string[]
          post_types?: string[]
          posts_per_month?: number | null
          publishing_by?: string | null
          reporting_frequency?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "custom_plan_social_marketing_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: true
            referencedRelation: "doctor_custom_plans"
            referencedColumns: ["doctor_id"]
          },
        ]
      }
      discount_campaigns: {
        Row: {
          active: boolean
          banner_text: string | null
          code: string | null
          created_at: string
          created_by: string | null
          discount_type: string
          ends_at: string | null
          id: string
          kind: string
          max_redemptions: number | null
          name: string
          new_doctors_only: boolean
          per_doctor_limit: number | null
          periods: string[]
          starts_at: string
          tiers: string[]
          updated_at: string
          value: number
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          banner_text?: string | null
          code?: string | null
          created_at?: string
          created_by?: string | null
          discount_type: string
          ends_at?: string | null
          id?: string
          kind: string
          max_redemptions?: number | null
          name: string
          new_doctors_only?: boolean
          per_doctor_limit?: number | null
          periods?: string[]
          starts_at?: string
          tiers?: string[]
          updated_at?: string
          value: number
        }
        Update: {
          active?: boolean
          banner_text?: string | null
          code?: string | null
          created_at?: string
          created_by?: string | null
          discount_type?: string
          ends_at?: string | null
          id?: string
          kind?: string
          max_redemptions?: number | null
          name?: string
          new_doctors_only?: boolean
          per_doctor_limit?: number | null
          periods?: string[]
          starts_at?: string
          tiers?: string[]
          updated_at?: string
          value?: number
        }
        Relationships: []
      }
      discount_redemptions: {
        Row: {
          amount_off: number
          campaign_id: string
          created_at: string
          doctor_id: string
          id: string
          payment_id: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount_off: number
          campaign_id: string
          created_at?: string
          doctor_id: string
          id?: string
          payment_id: string
          status?: string
          updated_at?: string
        }
        Update: {
          amount_off?: number
          campaign_id?: string
          created_at?: string
          doctor_id?: string
          id?: string
          payment_id?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "discount_redemptions_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "discount_campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "discount_redemptions_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "discount_redemptions_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: true
            referencedRelation: "plan_upgrade_payments"
            referencedColumns: ["id"]
          },
        ]
      }
      doctor_bank_accounts: {
        Row: {
          account_holder_name: string | null
          account_number: string | null
          created_at: string
          doctor_id: string
          id: string
          ifsc: string | null
          is_mock: boolean
          razorpay_contact_id: string | null
          razorpay_fund_account_id: string | null
          updated_at: string
          upi_id: string | null
          verified: boolean
        }
        ComputedFields: never
        Insert: {
          account_holder_name?: string | null
          account_number?: string | null
          created_at?: string
          doctor_id: string
          id?: string
          ifsc?: string | null
          is_mock?: boolean
          razorpay_contact_id?: string | null
          razorpay_fund_account_id?: string | null
          updated_at?: string
          upi_id?: string | null
          verified?: boolean
        }
        Update: {
          account_holder_name?: string | null
          account_number?: string | null
          created_at?: string
          doctor_id?: string
          id?: string
          ifsc?: string | null
          is_mock?: boolean
          razorpay_contact_id?: string | null
          razorpay_fund_account_id?: string | null
          updated_at?: string
          upi_id?: string | null
          verified?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "doctor_bank_accounts_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      doctor_custom_plans: {
        Row: {
          base_tier: string
          cancelled_by: string | null
          doctor_id: string
          extra_features: string[]
          monthly_appointments_limit: number | null
          monthly_price: number
          removed_features: string[]
          request_id: string | null
          status: string
          updated_at: string
          valid_from: string
          valid_until: string | null
        }
        ComputedFields: never
        Insert: {
          base_tier: string
          cancelled_by?: string | null
          doctor_id: string
          extra_features?: string[]
          monthly_appointments_limit?: number | null
          monthly_price: number
          removed_features?: string[]
          request_id?: string | null
          status?: string
          updated_at?: string
          valid_from?: string
          valid_until?: string | null
        }
        Update: {
          base_tier?: string
          cancelled_by?: string | null
          doctor_id?: string
          extra_features?: string[]
          monthly_appointments_limit?: number | null
          monthly_price?: number
          removed_features?: string[]
          request_id?: string | null
          status?: string
          updated_at?: string
          valid_from?: string
          valid_until?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "doctor_custom_plans_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "doctor_custom_plans_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: false
            referencedRelation: "plan_requests"
            referencedColumns: ["id"]
          },
        ]
      }
      doctor_feature_overrides: {
        Row: {
          doctor_id: string
          enabled: boolean
          expires_at: string | null
          feature_key: string
          granted_at: string
          granted_by: string
          id: string
          reason: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          doctor_id: string
          enabled: boolean
          expires_at?: string | null
          feature_key: string
          granted_at?: string
          granted_by: string
          id?: string
          reason?: string | null
          updated_at?: string
        }
        Update: {
          doctor_id?: string
          enabled?: boolean
          expires_at?: string | null
          feature_key?: string
          granted_at?: string
          granted_by?: string
          id?: string
          reason?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "doctor_feature_overrides_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "doctor_feature_overrides_feature_key_fkey"
            columns: ["feature_key"]
            isOneToOne: false
            referencedRelation: "features"
            referencedColumns: ["key"]
          },
        ]
      }
      doctor_ledger: {
        Row: {
          appointment_id: string
          commission_amount: number
          commission_percent: number
          created_at: string
          doctor_id: string
          doctor_share: number
          gross_amount: number
          id: string
          month: string
          paid: boolean
          payment_id: string
          payout_id: string | null
          refunded: boolean
          refunded_at: string | null
        }
        ComputedFields: never
        Insert: {
          appointment_id: string
          commission_amount: number
          commission_percent: number
          created_at?: string
          doctor_id: string
          doctor_share: number
          gross_amount: number
          id?: string
          month: string
          paid?: boolean
          payment_id: string
          payout_id?: string | null
          refunded?: boolean
          refunded_at?: string | null
        }
        Update: {
          appointment_id?: string
          commission_amount?: number
          commission_percent?: number
          created_at?: string
          doctor_id?: string
          doctor_share?: number
          gross_amount?: number
          id?: string
          month?: string
          paid?: boolean
          payment_id?: string
          payout_id?: string | null
          refunded?: boolean
          refunded_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "doctor_ledger_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "doctor_ledger_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "doctor_ledger_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: true
            referencedRelation: "payments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "doctor_ledger_payout_id_fkey"
            columns: ["payout_id"]
            isOneToOne: false
            referencedRelation: "payouts"
            referencedColumns: ["id"]
          },
        ]
      }
      doctor_notes: {
        Row: {
          content: string
          created_at: string
          doctor_id: string
          id: string
        }
        ComputedFields: never
        Insert: {
          content: string
          created_at?: string
          doctor_id: string
          id?: string
        }
        Update: {
          content?: string
          created_at?: string
          doctor_id?: string
          id?: string
        }
        Relationships: []
      }
      doctor_payment_routing: {
        Row: {
          doctor_id: string
          easebuzz_split_label: string | null
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          doctor_id: string
          easebuzz_split_label?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          doctor_id?: string
          easebuzz_split_label?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "doctor_payment_routing_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      doctor_verifications: {
        Row: {
          certificate_path: string | null
          doctor_id: string
          note: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          submitted_at: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          certificate_path?: string | null
          doctor_id: string
          note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          submitted_at?: string | null
          updated_at?: string
        }
        Update: {
          certificate_path?: string | null
          doctor_id?: string
          note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          submitted_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "doctor_verifications_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      drug_master: {
        Row: {
          brand_name: string | null
          composition: string | null
          created_at: string
          form: string
          generic_name: string
          generic_popularity: number
          id: string
          is_active: boolean
          is_jan_aushadhi: boolean
          is_nlem: boolean
          manufacturer: string | null
          product_name: string | null
          route: string | null
          schedule_class: string
          schedule_known: boolean
          search_text: string | null
          source: string
          source_code: string | null
          source_release: string | null
          strength: string | null
          therapeutic_class: string | null
          updated_at: string
          verified: boolean
        }
        ComputedFields: never
        Insert: {
          brand_name?: string | null
          composition?: string | null
          created_at?: string
          form: string
          generic_name: string
          generic_popularity?: number
          id?: string
          is_active?: boolean
          is_jan_aushadhi?: boolean
          is_nlem?: boolean
          manufacturer?: string | null
          product_name?: string | null
          route?: string | null
          schedule_class?: string
          schedule_known?: boolean
          search_text?: string | null
          source?: string
          source_code?: string | null
          source_release?: string | null
          strength?: string | null
          therapeutic_class?: string | null
          updated_at?: string
          verified?: boolean
        }
        Update: {
          brand_name?: string | null
          composition?: string | null
          created_at?: string
          form?: string
          generic_name?: string
          generic_popularity?: number
          id?: string
          is_active?: boolean
          is_jan_aushadhi?: boolean
          is_nlem?: boolean
          manufacturer?: string | null
          product_name?: string | null
          route?: string | null
          schedule_class?: string
          schedule_known?: boolean
          search_text?: string | null
          source?: string
          source_code?: string | null
          source_release?: string | null
          strength?: string | null
          therapeutic_class?: string | null
          updated_at?: string
          verified?: boolean
        }
        Relationships: []
      }
      drug_master_releases: {
        Row: {
          deactivated: number
          file_sha256: string | null
          finished_at: string | null
          inserted: number
          notes: string | null
          rejected: number
          release: string
          skipped: number
          source: string
          started_at: string
          updated: number
        }
        ComputedFields: never
        Insert: {
          deactivated?: number
          file_sha256?: string | null
          finished_at?: string | null
          inserted?: number
          notes?: string | null
          rejected?: number
          release: string
          skipped?: number
          source: string
          started_at?: string
          updated?: number
        }
        Update: {
          deactivated?: number
          file_sha256?: string | null
          finished_at?: string | null
          inserted?: number
          notes?: string | null
          rejected?: number
          release?: string
          skipped?: number
          source?: string
          started_at?: string
          updated?: number
        }
        Relationships: []
      }
      enquiries: {
        Row: {
          assigned_to: string | null
          city: string | null
          clinic_name: string | null
          created_at: string
          email: string
          id: string
          message: string | null
          name: string
          phone: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          assigned_to?: string | null
          city?: string | null
          clinic_name?: string | null
          created_at?: string
          email: string
          id?: string
          message?: string | null
          name: string
          phone?: string | null
          status?: string
        }
        Update: {
          assigned_to?: string | null
          city?: string | null
          clinic_name?: string | null
          created_at?: string
          email?: string
          id?: string
          message?: string | null
          name?: string
          phone?: string | null
          status?: string
        }
        Relationships: []
      }
      erx_clinic_prefs: {
        Row: {
          doctor_id: string
          kb_suggestions: boolean
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          doctor_id: string
          kb_suggestions?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          doctor_id?: string
          kb_suggestions?: boolean
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "erx_clinic_prefs_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      erx_events: {
        Row: {
          created_at: string
          doctor_id: string
          id: string
          kind: string
          practitioner_id: string | null
          ref: NonNullable<Json>
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          doctor_id: string
          id?: string
          kind: string
          practitioner_id?: string | null
          ref?: NonNullable<Json>
          user_id?: string | null
        }
        Update: {
          created_at?: string
          doctor_id?: string
          id?: string
          kind?: string
          practitioner_id?: string | null
          ref?: NonNullable<Json>
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "erx_events_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      erx_rules: {
        Row: {
          created_at: string
          enabled: boolean
          id: string
          kind: string
          name: string
          notes: string | null
          params: NonNullable<Json>
          reviewed_by: string | null
          reviewed_on: string | null
          severity: string
          source: string
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          enabled?: boolean
          id?: string
          kind: string
          name: string
          notes?: string | null
          params: NonNullable<Json>
          reviewed_by?: string | null
          reviewed_on?: string | null
          severity: string
          source: string
          updated_at?: string
          version?: number
        }
        Update: {
          created_at?: string
          enabled?: boolean
          id?: string
          kind?: string
          name?: string
          notes?: string | null
          params?: NonNullable<Json>
          reviewed_by?: string | null
          reviewed_on?: string | null
          severity?: string
          source?: string
          updated_at?: string
          version?: number
        }
        Relationships: []
      }
      features: {
        Row: {
          category: string
          default_min_tier: string
          description: string
          is_active: boolean
          is_requestable: boolean
          key: string
          label: string
          sort_order: number
        }
        ComputedFields: never
        Insert: {
          category?: string
          default_min_tier?: string
          description: string
          is_active?: boolean
          is_requestable?: boolean
          key: string
          label: string
          sort_order?: number
        }
        Update: {
          category?: string
          default_min_tier?: string
          description?: string
          is_active?: boolean
          is_requestable?: boolean
          key?: string
          label?: string
          sort_order?: number
        }
        Relationships: []
      }
      gallery_photos: {
        Row: {
          caption: string | null
          created_at: string
          doctor_id: string
          id: string
          photo_url: string
          sort_order: number
        }
        ComputedFields: never
        Insert: {
          caption?: string | null
          created_at?: string
          doctor_id: string
          id?: string
          photo_url: string
          sort_order?: number
        }
        Update: {
          caption?: string | null
          created_at?: string
          doctor_id?: string
          id?: string
          photo_url?: string
          sort_order?: number
        }
        Relationships: [
          {
            foreignKeyName: "gallery_photos_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      indexnow_state: {
        Row: {
          last_lastmod: string | null
          pinged_at: string
          url: string
        }
        ComputedFields: never
        Insert: {
          last_lastmod?: string | null
          pinged_at?: string
          url: string
        }
        Update: {
          last_lastmod?: string | null
          pinged_at?: string
          url?: string
        }
        Relationships: []
      }
      invoices: {
        Row: {
          amount: number
          appointment_id: string | null
          clinic_gstin: string | null
          commission_amount: number
          commission_percent: number
          created_at: string
          doctor_id: string
          gst_amount: number
          gst_rate: number
          id: string
          invoice_number: string
          net_amount: number | null
          patient_name: string
          payment_method: string | null
          payment_reference: string | null
          pharmacy_sale_id: string | null
          practitioner_id: string | null
          refunded_at: string | null
          service_name: string
          status: string
          total_amount: number
        }
        ComputedFields: never
        Insert: {
          amount?: number
          appointment_id?: string | null
          clinic_gstin?: string | null
          commission_amount?: number
          commission_percent?: number
          created_at?: string
          doctor_id: string
          gst_amount?: number
          gst_rate?: number
          id?: string
          invoice_number: string
          net_amount?: number | null
          patient_name: string
          payment_method?: string | null
          payment_reference?: string | null
          pharmacy_sale_id?: string | null
          practitioner_id?: string | null
          refunded_at?: string | null
          service_name: string
          status?: string
          total_amount?: number
        }
        Update: {
          amount?: number
          appointment_id?: string | null
          clinic_gstin?: string | null
          commission_amount?: number
          commission_percent?: number
          created_at?: string
          doctor_id?: string
          gst_amount?: number
          gst_rate?: number
          id?: string
          invoice_number?: string
          net_amount?: number | null
          patient_name?: string
          payment_method?: string | null
          payment_reference?: string | null
          pharmacy_sale_id?: string | null
          practitioner_id?: string | null
          refunded_at?: string | null
          service_name?: string
          status?: string
          total_amount?: number
        }
        Relationships: [
          {
            foreignKeyName: "invoices_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: true
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_pharmacy_sale_id_fkey"
            columns: ["pharmacy_sale_id"]
            isOneToOne: true
            referencedRelation: "pharmacy_sales"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_pharmacy_sale_id_fkey"
            columns: ["pharmacy_sale_id"]
            isOneToOne: true
            referencedRelation: "pharmacy_schedule_k_register"
            referencedColumns: ["sale_id"]
          },
          {
            foreignKeyName: "invoices_practitioner_id_fkey"
            columns: ["practitioner_id"]
            isOneToOne: false
            referencedRelation: "practitioners"
            referencedColumns: ["id"]
          },
        ]
      }
      kb_clinic_term_links: {
        Row: {
          condition_id: string
          created_at: string
          created_by: string
          doctor_id: string
          term_key: string
        }
        ComputedFields: never
        Insert: {
          condition_id: string
          created_at?: string
          created_by: string
          doctor_id: string
          term_key: string
        }
        Update: {
          condition_id?: string
          created_at?: string
          created_by?: string
          doctor_id?: string
          term_key?: string
        }
        Relationships: [
          {
            foreignKeyName: "kb_clinic_term_links_condition_id_fkey"
            columns: ["condition_id"]
            isOneToOne: false
            referencedRelation: "kb_conditions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "kb_clinic_term_links_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      kb_condition_terms: {
        Row: {
          condition_id: string
          enabled: boolean
          id: string
          lang: string
          origin: string
          reviewed_by: string | null
          reviewed_on: string | null
          term: string
          term_key: string
        }
        ComputedFields: never
        Insert: {
          condition_id: string
          enabled?: boolean
          id?: string
          lang: string
          origin: string
          reviewed_by?: string | null
          reviewed_on?: string | null
          term: string
          term_key: string
        }
        Update: {
          condition_id?: string
          enabled?: boolean
          id?: string
          lang?: string
          origin?: string
          reviewed_by?: string | null
          reviewed_on?: string | null
          term?: string
          term_key?: string
        }
        Relationships: [
          {
            foreignKeyName: "kb_condition_terms_condition_id_fkey"
            columns: ["condition_id"]
            isOneToOne: false
            referencedRelation: "kb_conditions"
            referencedColumns: ["id"]
          },
        ]
      }
      kb_conditions: {
        Row: {
          icd11_code: string | null
          id: string
          is_active: boolean
          label: string
          load_no: number | null
          release: string | null
          source: string
          source_code: string
        }
        ComputedFields: never
        Insert: {
          icd11_code?: string | null
          id?: string
          is_active?: boolean
          label: string
          load_no?: number | null
          release?: string | null
          source: string
          source_code: string
        }
        Update: {
          icd11_code?: string | null
          id?: string
          is_active?: boolean
          label?: string
          load_no?: number | null
          release?: string | null
          source?: string
          source_code?: string
        }
        Relationships: [
          {
            foreignKeyName: "kb_conditions_source_fkey"
            columns: ["source"]
            isOneToOne: false
            referencedRelation: "kb_sources"
            referencedColumns: ["code"]
          },
        ]
      }
      kb_recommendations: {
        Row: {
          atc_code: string | null
          aware_group: string | null
          children_list: boolean
          citation: string | null
          condition_id: string
          created_at: string
          drug_id: string | null
          enabled: boolean
          formulations: string | null
          generic_key: string
          id: string
          india_note: string | null
          is_active: boolean
          list_type: string | null
          load_no: number | null
          medicine: string
          origin: string
          release: string
          restrictions: string | null
          reviewed_by: string | null
          reviewed_on: string | null
          reviewer_registration: string | null
          reviewer_schedule: string
          source: string
          source_ref: string
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          atc_code?: string | null
          aware_group?: string | null
          children_list?: boolean
          citation?: string | null
          condition_id: string
          created_at?: string
          drug_id?: string | null
          enabled?: boolean
          formulations?: string | null
          generic_key: string
          id?: string
          india_note?: string | null
          is_active?: boolean
          list_type?: string | null
          load_no?: number | null
          medicine: string
          origin: string
          release: string
          restrictions?: string | null
          reviewed_by?: string | null
          reviewed_on?: string | null
          reviewer_registration?: string | null
          reviewer_schedule?: string
          source: string
          source_ref: string
          updated_at?: string
          version?: number
        }
        Update: {
          atc_code?: string | null
          aware_group?: string | null
          children_list?: boolean
          citation?: string | null
          condition_id?: string
          created_at?: string
          drug_id?: string | null
          enabled?: boolean
          formulations?: string | null
          generic_key?: string
          id?: string
          india_note?: string | null
          is_active?: boolean
          list_type?: string | null
          load_no?: number | null
          medicine?: string
          origin?: string
          release?: string
          restrictions?: string | null
          reviewed_by?: string | null
          reviewed_on?: string | null
          reviewer_registration?: string | null
          reviewer_schedule?: string
          source?: string
          source_ref?: string
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "kb_recommendations_condition_id_fkey"
            columns: ["condition_id"]
            isOneToOne: false
            referencedRelation: "kb_conditions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "kb_recommendations_drug_id_fkey"
            columns: ["drug_id"]
            isOneToOne: false
            referencedRelation: "drug_master"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "kb_recommendations_source_fkey"
            columns: ["source"]
            isOneToOne: false
            referencedRelation: "kb_sources"
            referencedColumns: ["code"]
          },
        ]
      }
      kb_releases: {
        Row: {
          file_sha256: string | null
          finished_at: string | null
          inserted: number
          load_no: number
          notes: string | null
          release: string
          retired: number
          retrieved_on: string
          source: string
          started_at: string
          unchanged: number
          updated: number
        }
        ComputedFields: never
        Insert: {
          file_sha256?: string | null
          finished_at?: string | null
          inserted?: number
          load_no?: number
          notes?: string | null
          release: string
          retired?: number
          retrieved_on: string
          source: string
          started_at?: string
          unchanged?: number
          updated?: number
        }
        Update: {
          file_sha256?: string | null
          finished_at?: string | null
          inserted?: number
          load_no?: number
          notes?: string | null
          release?: string
          retired?: number
          retrieved_on?: string
          source?: string
          started_at?: string
          unchanged?: number
          updated?: number
        }
        Relationships: [
          {
            foreignKeyName: "kb_releases_source_fkey"
            columns: ["source"]
            isOneToOne: false
            referencedRelation: "kb_sources"
            referencedColumns: ["code"]
          },
        ]
      }
      kb_review_events: {
        Row: {
          action: string
          actor: string | null
          after: Json | null
          at: string
          before: Json | null
          id: number
          target_id: string
          target_table: string
          version: number | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor?: string | null
          after?: Json | null
          at?: string
          before?: Json | null
          id?: never
          target_id: string
          target_table: string
          version?: number | null
        }
        Update: {
          action?: string
          actor?: string | null
          after?: Json | null
          at?: string
          before?: Json | null
          id?: never
          target_id?: string
          target_table?: string
          version?: number | null
        }
        Relationships: []
      }
      kb_sources: {
        Row: {
          attribution: string
          code: string
          commercial_use_ok: boolean
          homepage: string | null
          licence: string
          licence_url: string | null
          notes: string | null
          publisher: string
          title: string
        }
        ComputedFields: never
        Insert: {
          attribution: string
          code: string
          commercial_use_ok: boolean
          homepage?: string | null
          licence: string
          licence_url?: string | null
          notes?: string | null
          publisher: string
          title: string
        }
        Update: {
          attribution?: string
          code?: string
          commercial_use_ok?: boolean
          homepage?: string | null
          licence?: string
          licence_url?: string | null
          notes?: string | null
          publisher?: string
          title?: string
        }
        Relationships: []
      }
      mr_commission_checked: {
        Row: {
          checked_at: string
          payment_id: string
          rows_written: number
        }
        ComputedFields: never
        Insert: {
          checked_at?: string
          payment_id: string
          rows_written?: number
        }
        Update: {
          checked_at?: string
          payment_id?: string
          rows_written?: number
        }
        Relationships: [
          {
            foreignKeyName: "mr_commission_checked_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: true
            referencedRelation: "plan_upgrade_payments"
            referencedColumns: ["id"]
          },
        ]
      }
      mr_commission_overrides: {
        Row: {
          max_cycles: number | null
          mr_id: string
          reason: string | null
          tier1_percent: number | null
          tier2_percent: number | null
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          max_cycles?: number | null
          mr_id: string
          reason?: string | null
          tier1_percent?: number | null
          tier2_percent?: number | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          max_cycles?: number | null
          mr_id?: string
          reason?: string | null
          tier1_percent?: number | null
          tier2_percent?: number | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "mr_commission_overrides_mr_id_fkey"
            columns: ["mr_id"]
            isOneToOne: true
            referencedRelation: "mr_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mr_commission_settings: {
        Row: {
          key: string
          updated_at: string
          updated_by: string | null
          value: number
        }
        ComputedFields: never
        Insert: {
          key: string
          updated_at?: string
          updated_by?: string | null
          value: number
        }
        Update: {
          key?: string
          updated_at?: string
          updated_by?: string | null
          value?: number
        }
        Relationships: []
      }
      mr_commissions: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          base_amount: number
          billing_period: string
          commission: number
          created_at: string
          cycle_no: number
          doctor_id: string | null
          doctor_label: string | null
          due_at: string
          gross_amount: number
          gst_percent: number
          id: string
          mr_code_snapshot: string | null
          mr_id: string | null
          mr_name_snapshot: string | null
          paid_at: string | null
          paid_by: string | null
          payment_id: string | null
          payment_reference: string | null
          rate: number
          reverse_reason: string | null
          reversed_at: string | null
          reversed_by: string | null
          reversed_from_status: string | null
          slice_no: number
          slices_total: number
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          base_amount: number
          billing_period?: string
          commission: number
          created_at?: string
          cycle_no: number
          doctor_id?: string | null
          doctor_label?: string | null
          due_at?: string
          gross_amount: number
          gst_percent: number
          id?: string
          mr_code_snapshot?: string | null
          mr_id?: string | null
          mr_name_snapshot?: string | null
          paid_at?: string | null
          paid_by?: string | null
          payment_id?: string | null
          payment_reference?: string | null
          rate: number
          reverse_reason?: string | null
          reversed_at?: string | null
          reversed_by?: string | null
          reversed_from_status?: string | null
          slice_no?: number
          slices_total?: number
          status?: string
          updated_at?: string
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          base_amount?: number
          billing_period?: string
          commission?: number
          created_at?: string
          cycle_no?: number
          doctor_id?: string | null
          doctor_label?: string | null
          due_at?: string
          gross_amount?: number
          gst_percent?: number
          id?: string
          mr_code_snapshot?: string | null
          mr_id?: string | null
          mr_name_snapshot?: string | null
          paid_at?: string | null
          paid_by?: string | null
          payment_id?: string | null
          payment_reference?: string | null
          rate?: number
          reverse_reason?: string | null
          reversed_at?: string | null
          reversed_by?: string | null
          reversed_from_status?: string | null
          slice_no?: number
          slices_total?: number
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "mr_commissions_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mr_commissions_mr_id_fkey"
            columns: ["mr_id"]
            isOneToOne: false
            referencedRelation: "mr_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mr_commissions_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "plan_upgrade_payments"
            referencedColumns: ["id"]
          },
        ]
      }
      mr_invites: {
        Row: {
          city: string
          clinic_name: string | null
          contact_consent: boolean
          created_at: string
          doctor_name: string
          id: string
          invited_at: string
          mr_id: string
          notes: string | null
          phone: string
          specialty: string
          state: string
          status: string
          suggested_plan: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          city: string
          clinic_name?: string | null
          contact_consent: boolean
          created_at?: string
          doctor_name: string
          id?: string
          invited_at?: string
          mr_id: string
          notes?: string | null
          phone: string
          specialty: string
          state: string
          status?: string
          suggested_plan: string
          updated_at?: string
        }
        Update: {
          city?: string
          clinic_name?: string | null
          contact_consent?: boolean
          created_at?: string
          doctor_name?: string
          id?: string
          invited_at?: string
          mr_id?: string
          notes?: string | null
          phone?: string
          specialty?: string
          state?: string
          status?: string
          suggested_plan?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "mr_invites_mr_id_fkey"
            columns: ["mr_id"]
            isOneToOne: false
            referencedRelation: "mr_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mr_profiles: {
        Row: {
          city: string | null
          company: string | null
          created_at: string
          email: string
          full_name: string
          id: string
          mr_code: string
          onboarding_completed: boolean
          payout_verified: boolean
          phone: string
          reviewed_at: string | null
          reviewed_by: string | null
          state: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          city?: string | null
          company?: string | null
          created_at?: string
          email: string
          full_name: string
          id: string
          mr_code?: string
          onboarding_completed?: boolean
          payout_verified?: boolean
          phone: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          state: string
          status?: string
          updated_at?: string
        }
        Update: {
          city?: string | null
          company?: string | null
          created_at?: string
          email?: string
          full_name?: string
          id?: string
          mr_code?: string
          onboarding_completed?: boolean
          payout_verified?: boolean
          phone?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          state?: string
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      notification_logs: {
        Row: {
          appointment_id: string | null
          channel: Database["public"]["Enums"]["notification_channel"]
          created_at: string
          dedupe_key: string | null
          delivered_at: string | null
          doctor_id: string
          error_message: string | null
          id: string
          is_test: boolean
          message: string
          notification_type: string
          patient_id: string | null
          provider: string | null
          provider_message_id: string | null
          read_at: string | null
          recipient: string | null
          reminder_id: string | null
          scheduled_at: string
          sent_at: string | null
          status: Database["public"]["Enums"]["notification_status"]
          template_name: string | null
        }
        ComputedFields: never
        Insert: {
          appointment_id?: string | null
          channel: Database["public"]["Enums"]["notification_channel"]
          created_at?: string
          dedupe_key?: string | null
          delivered_at?: string | null
          doctor_id: string
          error_message?: string | null
          id?: string
          is_test?: boolean
          message: string
          notification_type?: string
          patient_id?: string | null
          provider?: string | null
          provider_message_id?: string | null
          read_at?: string | null
          recipient?: string | null
          reminder_id?: string | null
          scheduled_at?: string
          sent_at?: string | null
          status?: Database["public"]["Enums"]["notification_status"]
          template_name?: string | null
        }
        Update: {
          appointment_id?: string | null
          channel?: Database["public"]["Enums"]["notification_channel"]
          created_at?: string
          dedupe_key?: string | null
          delivered_at?: string | null
          doctor_id?: string
          error_message?: string | null
          id?: string
          is_test?: boolean
          message?: string
          notification_type?: string
          patient_id?: string | null
          provider?: string | null
          provider_message_id?: string | null
          read_at?: string | null
          recipient?: string | null
          reminder_id?: string | null
          scheduled_at?: string
          sent_at?: string | null
          status?: Database["public"]["Enums"]["notification_status"]
          template_name?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "notification_logs_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_logs_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_logs_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_logs_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients_with_doctors"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_logs_reminder_id_fkey"
            columns: ["reminder_id"]
            isOneToOne: false
            referencedRelation: "patient_checkup_reminders"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          created_at: string
          doctor_id: string
          id: string
          is_read: boolean
          message: string
          recipient_user_id: string
          sender_id: string | null
          source_type: string
          ticket_id: string | null
          title: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          doctor_id: string
          id?: string
          is_read?: boolean
          message: string
          recipient_user_id: string
          sender_id?: string | null
          source_type: string
          ticket_id?: string | null
          title: string
        }
        Update: {
          created_at?: string
          doctor_id?: string
          id?: string
          is_read?: boolean
          message?: string
          recipient_user_id?: string
          sender_id?: string | null
          source_type?: string
          ticket_id?: string | null
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_ticket_id_fkey"
            columns: ["ticket_id"]
            isOneToOne: false
            referencedRelation: "support_tickets"
            referencedColumns: ["id"]
          },
        ]
      }
      packages: {
        Row: {
          active: boolean
          created_at: string
          doctor_id: string
          duration: string | null
          features: Json | null
          id: string
          is_popular: boolean
          name: string
          original_price: number | null
          price: number
          slots_available: number | null
          sort_order: number
          tagline: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          doctor_id: string
          duration?: string | null
          features?: Json | null
          id?: string
          is_popular?: boolean
          name: string
          original_price?: number | null
          price?: number
          slots_available?: number | null
          sort_order?: number
          tagline?: string | null
          updated_at?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          doctor_id?: string
          duration?: string | null
          features?: Json | null
          id?: string
          is_popular?: boolean
          name?: string
          original_price?: number | null
          price?: number
          slots_available?: number | null
          sort_order?: number
          tagline?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "packages_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_allergies: {
        Row: {
          allergy_name: string
          allergy_type: Database["public"]["Enums"]["allergy_type"]
          created_at: string
          created_by: string
          deleted_at: string | null
          doctor_id: string
          drug_id: string | null
          id: string
          is_active: boolean
          notes: string | null
          patient_id: string
          reaction: string | null
          severity: Database["public"]["Enums"]["allergy_severity"]
          updated_at: string
          updated_by: string
        }
        ComputedFields: never
        Insert: {
          allergy_name: string
          allergy_type?: Database["public"]["Enums"]["allergy_type"]
          created_at?: string
          created_by?: string
          deleted_at?: string | null
          doctor_id: string
          drug_id?: string | null
          id?: string
          is_active?: boolean
          notes?: string | null
          patient_id: string
          reaction?: string | null
          severity?: Database["public"]["Enums"]["allergy_severity"]
          updated_at?: string
          updated_by?: string
        }
        Update: {
          allergy_name?: string
          allergy_type?: Database["public"]["Enums"]["allergy_type"]
          created_at?: string
          created_by?: string
          deleted_at?: string | null
          doctor_id?: string
          drug_id?: string | null
          id?: string
          is_active?: boolean
          notes?: string | null
          patient_id?: string
          reaction?: string | null
          severity?: Database["public"]["Enums"]["allergy_severity"]
          updated_at?: string
          updated_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "patient_allergies_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_allergies_drug_id_fkey"
            columns: ["drug_id"]
            isOneToOne: false
            referencedRelation: "drug_master"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_allergies_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_allergies_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients_with_doctors"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_checkup_reminders: {
        Row: {
          appointment_id: string | null
          created_at: string
          created_by: string
          custom_interval_days: number | null
          doctor_id: string
          frequency: Database["public"]["Enums"]["checkup_frequency"]
          id: string
          in_app_enabled: boolean
          last_reminder_sent_at: string | null
          medical_record_id: string | null
          next_checkup_date: string
          next_reminder_at: string
          patient_id: string
          reminder_before_days: number
          sms_enabled: boolean
          status: Database["public"]["Enums"]["reminder_status"]
          updated_at: string
          updated_by: string
          whatsapp_enabled: boolean
        }
        ComputedFields: never
        Insert: {
          appointment_id?: string | null
          created_at?: string
          created_by: string
          custom_interval_days?: number | null
          doctor_id: string
          frequency?: Database["public"]["Enums"]["checkup_frequency"]
          id?: string
          in_app_enabled?: boolean
          last_reminder_sent_at?: string | null
          medical_record_id?: string | null
          next_checkup_date: string
          next_reminder_at: string
          patient_id: string
          reminder_before_days?: number
          sms_enabled?: boolean
          status?: Database["public"]["Enums"]["reminder_status"]
          updated_at?: string
          updated_by: string
          whatsapp_enabled?: boolean
        }
        Update: {
          appointment_id?: string | null
          created_at?: string
          created_by?: string
          custom_interval_days?: number | null
          doctor_id?: string
          frequency?: Database["public"]["Enums"]["checkup_frequency"]
          id?: string
          in_app_enabled?: boolean
          last_reminder_sent_at?: string | null
          medical_record_id?: string | null
          next_checkup_date?: string
          next_reminder_at?: string
          patient_id?: string
          reminder_before_days?: number
          sms_enabled?: boolean
          status?: Database["public"]["Enums"]["reminder_status"]
          updated_at?: string
          updated_by?: string
          whatsapp_enabled?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "patient_checkup_reminders_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_checkup_reminders_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_checkup_reminders_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_checkup_reminders_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients_with_doctors"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_clinical_flags: {
        Row: {
          doctor_id: string
          kidney: string
          lactating: boolean
          patient_id: string
          pregnancy: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          doctor_id: string
          kidney?: string
          lactating?: boolean
          patient_id: string
          pregnancy?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          doctor_id?: string
          kidney?: string
          lactating?: boolean
          patient_id?: string
          pregnancy?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "patient_clinical_flags_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_clinical_flags_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: true
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_clinical_flags_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: true
            referencedRelation: "patients_with_doctors"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_conditions: {
        Row: {
          condition_name: string
          created_at: string
          created_by: string
          deleted_at: string | null
          diagnosis_date: string | null
          doctor_id: string
          id: string
          notes: string | null
          patient_id: string
          status: Database["public"]["Enums"]["condition_status"]
          treatment_history: string | null
          updated_at: string
          updated_by: string
        }
        ComputedFields: never
        Insert: {
          condition_name: string
          created_at?: string
          created_by?: string
          deleted_at?: string | null
          diagnosis_date?: string | null
          doctor_id: string
          id?: string
          notes?: string | null
          patient_id: string
          status?: Database["public"]["Enums"]["condition_status"]
          treatment_history?: string | null
          updated_at?: string
          updated_by?: string
        }
        Update: {
          condition_name?: string
          created_at?: string
          created_by?: string
          deleted_at?: string | null
          diagnosis_date?: string | null
          doctor_id?: string
          id?: string
          notes?: string | null
          patient_id?: string
          status?: Database["public"]["Enums"]["condition_status"]
          treatment_history?: string | null
          updated_at?: string
          updated_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "patient_conditions_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_conditions_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_conditions_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients_with_doctors"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_documents: {
        Row: {
          created_at: string
          created_by: string
          deleted_at: string | null
          doctor_id: string
          document_date: string
          document_name: string
          document_type: Database["public"]["Enums"]["medical_document_type"]
          file_path: string
          file_type: string | null
          id: string
          notes: string | null
          patient_id: string
          practitioner_id: string | null
          visit_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string
          deleted_at?: string | null
          doctor_id: string
          document_date?: string
          document_name: string
          document_type?: Database["public"]["Enums"]["medical_document_type"]
          file_path: string
          file_type?: string | null
          id?: string
          notes?: string | null
          patient_id: string
          practitioner_id?: string | null
          visit_id?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string
          deleted_at?: string | null
          doctor_id?: string
          document_date?: string
          document_name?: string
          document_type?: Database["public"]["Enums"]["medical_document_type"]
          file_path?: string
          file_type?: string | null
          id?: string
          notes?: string | null
          patient_id?: string
          practitioner_id?: string | null
          visit_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "patient_documents_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_documents_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_documents_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients_with_doctors"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_documents_practitioner_fk"
            columns: ["practitioner_id", "doctor_id"]
            isOneToOne: false
            referencedRelation: "practitioners"
            referencedColumns: ["id", "doctor_id"]
          },
          {
            foreignKeyName: "patient_documents_visit_id_fkey"
            columns: ["visit_id"]
            isOneToOne: false
            referencedRelation: "patient_visits"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_family_history: {
        Row: {
          condition: string
          created_at: string
          created_by: string
          deleted_at: string | null
          doctor_id: string
          family_member: string
          id: string
          notes: string | null
          patient_id: string
          relationship: string | null
          updated_at: string
          updated_by: string
        }
        ComputedFields: never
        Insert: {
          condition: string
          created_at?: string
          created_by?: string
          deleted_at?: string | null
          doctor_id: string
          family_member: string
          id?: string
          notes?: string | null
          patient_id: string
          relationship?: string | null
          updated_at?: string
          updated_by?: string
        }
        Update: {
          condition?: string
          created_at?: string
          created_by?: string
          deleted_at?: string | null
          doctor_id?: string
          family_member?: string
          id?: string
          notes?: string | null
          patient_id?: string
          relationship?: string | null
          updated_at?: string
          updated_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "patient_family_history_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_family_history_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_family_history_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients_with_doctors"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_import_overrides: {
        Row: {
          doctor_id: string
          mode: string
          reason: string
          set_at: string
          set_by: string
          until: string | null
        }
        ComputedFields: never
        Insert: {
          doctor_id: string
          mode: string
          reason: string
          set_at?: string
          set_by: string
          until?: string | null
        }
        Update: {
          doctor_id?: string
          mode?: string
          reason?: string
          set_at?: string
          set_by?: string
          until?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "patient_import_overrides_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_import_requests: {
        Row: {
          approved_cap: number | null
          cap_at_request: number
          created_at: string
          decided_at: string | null
          doctor_id: string
          doctor_note: string | null
          id: string
          patient_count: number
          requested_cap: number
          reviewer_id: string | null
          reviewer_note: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          approved_cap?: number | null
          cap_at_request?: number
          created_at?: string
          decided_at?: string | null
          doctor_id: string
          doctor_note?: string | null
          id?: string
          patient_count?: number
          requested_cap: number
          reviewer_id?: string | null
          reviewer_note?: string | null
          status?: string
        }
        Update: {
          approved_cap?: number | null
          cap_at_request?: number
          created_at?: string
          decided_at?: string | null
          doctor_id?: string
          doctor_note?: string | null
          id?: string
          patient_count?: number
          requested_cap?: number
          reviewer_id?: string | null
          reviewer_note?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "patient_import_requests_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_imports: {
        Row: {
          created_at: string
          doctor_id: string
          file_name: string | null
          id: string
          rows_duplicate: number
          rows_inserted: number
          rows_received: number
          rows_rejected: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          doctor_id: string
          file_name?: string | null
          id?: string
          rows_duplicate: number
          rows_inserted: number
          rows_received: number
          rows_rejected: number
          user_id: string
        }
        Update: {
          created_at?: string
          doctor_id?: string
          file_name?: string | null
          id?: string
          rows_duplicate?: number
          rows_inserted?: number
          rows_received?: number
          rows_rejected?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "patient_imports_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_insert_counters: {
        Row: {
          bk_n: number
          bk_start: string
          day_n: number
          day_start: string
          doctor_id: string
          n: number
          window_start: string
        }
        ComputedFields: never
        Insert: {
          bk_n?: number
          bk_start?: string
          day_n?: number
          day_start?: string
          doctor_id: string
          n: number
          window_start: string
        }
        Update: {
          bk_n?: number
          bk_start?: string
          day_n?: number
          day_start?: string
          doctor_id?: string
          n?: number
          window_start?: string
        }
        Relationships: [
          {
            foreignKeyName: "patient_insert_counters_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_medications: {
        Row: {
          created_at: string
          created_by: string
          deleted_at: string | null
          doctor_id: string
          dosage: string | null
          end_date: string | null
          frequency: string | null
          id: string
          medicine_name: string
          patient_id: string
          prescribed_by: string | null
          prescription_id: string | null
          purpose: string | null
          source: string
          start_date: string | null
          status: Database["public"]["Enums"]["medication_status"]
          updated_at: string
          updated_by: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string
          deleted_at?: string | null
          doctor_id: string
          dosage?: string | null
          end_date?: string | null
          frequency?: string | null
          id?: string
          medicine_name: string
          patient_id: string
          prescribed_by?: string | null
          prescription_id?: string | null
          purpose?: string | null
          source?: string
          start_date?: string | null
          status?: Database["public"]["Enums"]["medication_status"]
          updated_at?: string
          updated_by?: string
        }
        Update: {
          created_at?: string
          created_by?: string
          deleted_at?: string | null
          doctor_id?: string
          dosage?: string | null
          end_date?: string | null
          frequency?: string | null
          id?: string
          medicine_name?: string
          patient_id?: string
          prescribed_by?: string | null
          prescription_id?: string | null
          purpose?: string | null
          source?: string
          start_date?: string | null
          status?: Database["public"]["Enums"]["medication_status"]
          updated_at?: string
          updated_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "patient_medications_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_medications_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_medications_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients_with_doctors"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_medications_prescription_id_fkey"
            columns: ["prescription_id"]
            isOneToOne: false
            referencedRelation: "prescriptions"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_queries: {
        Row: {
          created_at: string
          doctor_id: string
          email: string | null
          id: string
          message: string
          name: string
          phone: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          doctor_id: string
          email?: string | null
          id?: string
          message: string
          name: string
          phone?: string | null
          status?: string
        }
        Update: {
          created_at?: string
          doctor_id?: string
          email?: string | null
          id?: string
          message?: string
          name?: string
          phone?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "patient_queries_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_surgeries: {
        Row: {
          created_at: string
          created_by: string
          deleted_at: string | null
          doctor_id: string
          event_date: string | null
          hospital: string | null
          id: string
          notes: string | null
          outcome: string | null
          patient_id: string
          reason: string | null
          title: string
          updated_at: string
          updated_by: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string
          deleted_at?: string | null
          doctor_id: string
          event_date?: string | null
          hospital?: string | null
          id?: string
          notes?: string | null
          outcome?: string | null
          patient_id: string
          reason?: string | null
          title: string
          updated_at?: string
          updated_by?: string
        }
        Update: {
          created_at?: string
          created_by?: string
          deleted_at?: string | null
          doctor_id?: string
          event_date?: string | null
          hospital?: string | null
          id?: string
          notes?: string | null
          outcome?: string | null
          patient_id?: string
          reason?: string | null
          title?: string
          updated_at?: string
          updated_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "patient_surgeries_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_surgeries_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_surgeries_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients_with_doctors"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_visits: {
        Row: {
          appointment_id: string | null
          consultation_type: string | null
          created_at: string
          created_by: string
          deleted_at: string | null
          diagnosis: string | null
          doctor_id: string
          doctor_notes: string | null
          follow_up_date: string | null
          id: string
          patient_id: string
          practitioner_id: string
          reason_for_visit: string | null
          symptoms: string | null
          updated_at: string
          updated_by: string
          visit_date: string
        }
        ComputedFields: never
        Insert: {
          appointment_id?: string | null
          consultation_type?: string | null
          created_at?: string
          created_by?: string
          deleted_at?: string | null
          diagnosis?: string | null
          doctor_id: string
          doctor_notes?: string | null
          follow_up_date?: string | null
          id?: string
          patient_id: string
          practitioner_id?: string
          reason_for_visit?: string | null
          symptoms?: string | null
          updated_at?: string
          updated_by?: string
          visit_date?: string
        }
        Update: {
          appointment_id?: string | null
          consultation_type?: string | null
          created_at?: string
          created_by?: string
          deleted_at?: string | null
          diagnosis?: string | null
          doctor_id?: string
          doctor_notes?: string | null
          follow_up_date?: string | null
          id?: string
          patient_id?: string
          practitioner_id?: string
          reason_for_visit?: string | null
          symptoms?: string | null
          updated_at?: string
          updated_by?: string
          visit_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "patient_visits_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_visits_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_visits_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_visits_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients_with_doctors"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_visits_practitioner_fk"
            columns: ["practitioner_id", "doctor_id"]
            isOneToOne: false
            referencedRelation: "practitioners"
            referencedColumns: ["id", "doctor_id"]
          },
        ]
      }
      patient_vitals: {
        Row: {
          appointment_id: string | null
          blood_pressure: string | null
          bmi: number | null
          created_at: string
          created_by: string
          doctor_id: string
          height: number | null
          id: string
          patient_id: string
          pulse: number | null
          recorded_date: string
          respiratory_rate: number | null
          spo2: number | null
          temperature: number | null
          visit_id: string | null
          weight: number | null
        }
        ComputedFields: never
        Insert: {
          appointment_id?: string | null
          blood_pressure?: string | null
          bmi?: number | null
          created_at?: string
          created_by?: string
          doctor_id: string
          height?: number | null
          id?: string
          patient_id: string
          pulse?: number | null
          recorded_date?: string
          respiratory_rate?: number | null
          spo2?: number | null
          temperature?: number | null
          visit_id?: string | null
          weight?: number | null
        }
        Update: {
          appointment_id?: string | null
          blood_pressure?: string | null
          bmi?: number | null
          created_at?: string
          created_by?: string
          doctor_id?: string
          height?: number | null
          id?: string
          patient_id?: string
          pulse?: number | null
          recorded_date?: string
          respiratory_rate?: number | null
          spo2?: number | null
          temperature?: number | null
          visit_id?: string | null
          weight?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "patient_vitals_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_vitals_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_vitals_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_vitals_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients_with_doctors"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_vitals_visit_id_fkey"
            columns: ["visit_id"]
            isOneToOne: false
            referencedRelation: "patient_visits"
            referencedColumns: ["id"]
          },
        ]
      }
      patients: {
        Row: {
          address: string | null
          age: number | null
          auto_created: boolean
          blood_group: string | null
          created_at: string
          doctor_id: string
          email: string | null
          emergency_contact_name: string | null
          emergency_contact_phone: string | null
          first_visit: string | null
          gender: string | null
          id: string
          last_visit: string | null
          name: string
          notes: string | null
          patient_since: string | null
          phone: string
          total_visits: number
          updated_at: string
          weight: number | null
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          age?: number | null
          auto_created?: boolean
          blood_group?: string | null
          created_at?: string
          doctor_id: string
          email?: string | null
          emergency_contact_name?: string | null
          emergency_contact_phone?: string | null
          first_visit?: string | null
          gender?: string | null
          id?: string
          last_visit?: string | null
          name: string
          notes?: string | null
          patient_since?: string | null
          phone: string
          total_visits?: number
          updated_at?: string
          weight?: number | null
        }
        Update: {
          address?: string | null
          age?: number | null
          auto_created?: boolean
          blood_group?: string | null
          created_at?: string
          doctor_id?: string
          email?: string | null
          emergency_contact_name?: string | null
          emergency_contact_phone?: string | null
          first_visit?: string | null
          gender?: string | null
          id?: string
          last_visit?: string | null
          name?: string
          notes?: string | null
          patient_since?: string | null
          phone?: string
          total_visits?: number
          updated_at?: string
          weight?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "patients_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      payments: {
        Row: {
          amount: number
          appointment_id: string | null
          commission_amount: number
          commission_percent: number
          created_at: string
          currency: string
          doctor_id: string
          doctor_share: number
          gateway: string | null
          id: string
          is_mock: boolean
          method: string | null
          needs_refund: boolean
          pending_booking: Json | null
          raw_response: Json | null
          razorpay_order_id: string | null
          razorpay_payment_id: string | null
          razorpay_signature: string | null
          service_id: string | null
          status: Database["public"]["Enums"]["payment_txn_status"]
          transfer_status: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          appointment_id?: string | null
          commission_amount?: number
          commission_percent?: number
          created_at?: string
          currency?: string
          doctor_id: string
          doctor_share?: number
          gateway?: string | null
          id?: string
          is_mock?: boolean
          method?: string | null
          needs_refund?: boolean
          pending_booking?: Json | null
          raw_response?: Json | null
          razorpay_order_id?: string | null
          razorpay_payment_id?: string | null
          razorpay_signature?: string | null
          service_id?: string | null
          status?: Database["public"]["Enums"]["payment_txn_status"]
          transfer_status?: string | null
          updated_at?: string
        }
        Update: {
          amount?: number
          appointment_id?: string | null
          commission_amount?: number
          commission_percent?: number
          created_at?: string
          currency?: string
          doctor_id?: string
          doctor_share?: number
          gateway?: string | null
          id?: string
          is_mock?: boolean
          method?: string | null
          needs_refund?: boolean
          pending_booking?: Json | null
          raw_response?: Json | null
          razorpay_order_id?: string | null
          razorpay_payment_id?: string | null
          razorpay_signature?: string | null
          service_id?: string | null
          status?: Database["public"]["Enums"]["payment_txn_status"]
          transfer_status?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "payments_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_service_id_fkey"
            columns: ["service_id"]
            isOneToOne: false
            referencedRelation: "services"
            referencedColumns: ["id"]
          },
        ]
      }
      payouts: {
        Row: {
          created_at: string
          doctor_id: string
          failure_reason: string | null
          id: string
          initiated_by: string | null
          is_mock: boolean
          month: string
          notes: string | null
          razorpay_fund_account_id: string | null
          razorpay_payout_id: string | null
          status: Database["public"]["Enums"]["payout_status"]
          total_amount: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          doctor_id: string
          failure_reason?: string | null
          id?: string
          initiated_by?: string | null
          is_mock?: boolean
          month: string
          notes?: string | null
          razorpay_fund_account_id?: string | null
          razorpay_payout_id?: string | null
          status?: Database["public"]["Enums"]["payout_status"]
          total_amount: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          doctor_id?: string
          failure_reason?: string | null
          id?: string
          initiated_by?: string | null
          is_mock?: boolean
          month?: string
          notes?: string | null
          razorpay_fund_account_id?: string | null
          razorpay_payout_id?: string | null
          status?: Database["public"]["Enums"]["payout_status"]
          total_amount?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "payouts_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      pending_plans: {
        Row: {
          activation_date: string
          billing_period: string
          created_at: string | null
          doctor_id: string
          id: string
          payment_id: string
          target_tier: string
        }
        ComputedFields: never
        Insert: {
          activation_date: string
          billing_period?: string
          created_at?: string | null
          doctor_id: string
          id?: string
          payment_id: string
          target_tier: string
        }
        Update: {
          activation_date?: string
          billing_period?: string
          created_at?: string | null
          doctor_id?: string
          id?: string
          payment_id?: string
          target_tier?: string
        }
        Relationships: [
          {
            foreignKeyName: "pending_plans_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pending_plans_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "plan_upgrade_payments"
            referencedColumns: ["id"]
          },
        ]
      }
      pharmacy_access_log: {
        Row: {
          accessed_by: string
          action: string
          created_at: string
          doctor_id: string
          from_date: string
          id: string
          to_date: string
        }
        ComputedFields: never
        Insert: {
          accessed_by: string
          action?: string
          created_at?: string
          doctor_id: string
          from_date: string
          id?: string
          to_date: string
        }
        Update: {
          accessed_by?: string
          action?: string
          created_at?: string
          doctor_id?: string
          from_date?: string
          id?: string
          to_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "pharmacy_access_log_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      pharmacy_batches: {
        Row: {
          batch_number: string
          cost_price: number
          created_at: string
          doctor_id: string
          expiry_date: string
          grn_line_id: string | null
          id: string
          item_id: string
          manufacturing_date: string | null
          mrp: number
          shelf_location: string | null
          stock_qty: number
        }
        ComputedFields: never
        Insert: {
          batch_number: string
          cost_price: number
          created_at?: string
          doctor_id: string
          expiry_date: string
          grn_line_id?: string | null
          id?: string
          item_id: string
          manufacturing_date?: string | null
          mrp: number
          shelf_location?: string | null
          stock_qty?: number
        }
        Update: {
          batch_number?: string
          cost_price?: number
          created_at?: string
          doctor_id?: string
          expiry_date?: string
          grn_line_id?: string | null
          id?: string
          item_id?: string
          manufacturing_date?: string | null
          mrp?: number
          shelf_location?: string | null
          stock_qty?: number
        }
        Relationships: [
          {
            foreignKeyName: "pharmacy_batches_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_batches_grn_line_id_fkey"
            columns: ["grn_line_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_grn_lines"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_batches_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_catalog_v"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_batches_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_batches_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_stock_v"
            referencedColumns: ["item_id"]
          },
        ]
      }
      pharmacy_catalog_imports: {
        Row: {
          batches_past_expiry: number
          cost_price_assumed: number
          created_at: string
          doctor_id: string
          file_name: string | null
          id: string
          rows_duplicate: number
          rows_inserted: number
          rows_received: number
          rows_rejected: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          batches_past_expiry?: number
          cost_price_assumed?: number
          created_at?: string
          doctor_id: string
          file_name?: string | null
          id?: string
          rows_duplicate: number
          rows_inserted: number
          rows_received: number
          rows_rejected: number
          user_id: string
        }
        Update: {
          batches_past_expiry?: number
          cost_price_assumed?: number
          created_at?: string
          doctor_id?: string
          file_name?: string | null
          id?: string
          rows_duplicate?: number
          rows_inserted?: number
          rows_received?: number
          rows_rejected?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pharmacy_catalog_imports_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      pharmacy_compliance_export_log: {
        Row: {
          created_at: string
          doctor_id: string
          exported_by: string
          format: string
          from_date: string
          id: string
          to_date: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          doctor_id: string
          exported_by: string
          format: string
          from_date: string
          id?: string
          to_date: string
        }
        Update: {
          created_at?: string
          doctor_id?: string
          exported_by?: string
          format?: string
          from_date?: string
          id?: string
          to_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "pharmacy_compliance_export_log_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      pharmacy_grn: {
        Row: {
          created_at: string
          doctor_id: string
          grn_number: string
          id: string
          po_id: string | null
          received_by: string | null
          received_date: string
          supplier_id: string
          supplier_invoice_date: string | null
          supplier_invoice_number: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          doctor_id: string
          grn_number: string
          id?: string
          po_id?: string | null
          received_by?: string | null
          received_date?: string
          supplier_id: string
          supplier_invoice_date?: string | null
          supplier_invoice_number?: string | null
        }
        Update: {
          created_at?: string
          doctor_id?: string
          grn_number?: string
          id?: string
          po_id?: string | null
          received_by?: string | null
          received_date?: string
          supplier_id?: string
          supplier_invoice_date?: string | null
          supplier_invoice_number?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "pharmacy_grn_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_grn_po_id_fkey"
            columns: ["po_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_purchase_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_grn_supplier_id_fkey"
            columns: ["supplier_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_suppliers"
            referencedColumns: ["id"]
          },
        ]
      }
      pharmacy_grn_lines: {
        Row: {
          batch_number: string
          expiry_date: string
          grn_id: string
          id: string
          item_id: string
          manufacturing_date: string | null
          mrp: number
          po_line_id: string | null
          received_qty: number
          unit_cost: number
        }
        ComputedFields: never
        Insert: {
          batch_number: string
          expiry_date: string
          grn_id: string
          id?: string
          item_id: string
          manufacturing_date?: string | null
          mrp: number
          po_line_id?: string | null
          received_qty: number
          unit_cost: number
        }
        Update: {
          batch_number?: string
          expiry_date?: string
          grn_id?: string
          id?: string
          item_id?: string
          manufacturing_date?: string | null
          mrp?: number
          po_line_id?: string | null
          received_qty?: number
          unit_cost?: number
        }
        Relationships: [
          {
            foreignKeyName: "pharmacy_grn_lines_grn_id_fkey"
            columns: ["grn_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_grn"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_grn_lines_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_catalog_v"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_grn_lines_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_grn_lines_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_stock_v"
            referencedColumns: ["item_id"]
          },
          {
            foreignKeyName: "pharmacy_grn_lines_po_line_id_fkey"
            columns: ["po_line_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_po_lines"
            referencedColumns: ["id"]
          },
        ]
      }
      pharmacy_gst_rates: {
        Row: {
          created_at: string
          created_by: string | null
          effective_from: string
          effective_to: string | null
          id: string
          item_id: string
          rate_percent: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          effective_from: string
          effective_to?: string | null
          id?: string
          item_id: string
          rate_percent: number
        }
        Update: {
          created_at?: string
          created_by?: string | null
          effective_from?: string
          effective_to?: string | null
          id?: string
          item_id?: string
          rate_percent?: number
        }
        Relationships: [
          {
            foreignKeyName: "pharmacy_gst_rates_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_catalog_v"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_gst_rates_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_gst_rates_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_stock_v"
            referencedColumns: ["item_id"]
          },
        ]
      }
      pharmacy_items: {
        Row: {
          barcode: string | null
          brand_name: string | null
          created_at: string
          doctor_id: string
          form: string
          generic_name: string | null
          hsn_code: string | null
          id: string
          is_active: boolean
          manufacturer: string | null
          master_drug_id: string | null
          max_stock_level: number | null
          name: string
          pack_size: number
          reorder_level: number
          reorder_qty: number
          schedule_class: string
          shelf_location: string | null
          strength: string | null
          unit_of_measure: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          barcode?: string | null
          brand_name?: string | null
          created_at?: string
          doctor_id: string
          form: string
          generic_name?: string | null
          hsn_code?: string | null
          id?: string
          is_active?: boolean
          manufacturer?: string | null
          master_drug_id?: string | null
          max_stock_level?: number | null
          name: string
          pack_size?: number
          reorder_level?: number
          reorder_qty?: number
          schedule_class?: string
          shelf_location?: string | null
          strength?: string | null
          unit_of_measure?: string
          updated_at?: string
        }
        Update: {
          barcode?: string | null
          brand_name?: string | null
          created_at?: string
          doctor_id?: string
          form?: string
          generic_name?: string | null
          hsn_code?: string | null
          id?: string
          is_active?: boolean
          manufacturer?: string | null
          master_drug_id?: string | null
          max_stock_level?: number | null
          name?: string
          pack_size?: number
          reorder_level?: number
          reorder_qty?: number
          schedule_class?: string
          shelf_location?: string | null
          strength?: string | null
          unit_of_measure?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "pharmacy_items_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_items_master_drug_id_fkey"
            columns: ["master_drug_id"]
            isOneToOne: false
            referencedRelation: "drug_master"
            referencedColumns: ["id"]
          },
        ]
      }
      pharmacy_label_counters: {
        Row: {
          doctor_id: string
          last_number: number
        }
        ComputedFields: never
        Insert: {
          doctor_id: string
          last_number?: number
        }
        Update: {
          doctor_id?: string
          last_number?: number
        }
        Relationships: [
          {
            foreignKeyName: "pharmacy_label_counters_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      pharmacy_mode_change_log: {
        Row: {
          changed_at: string
          changed_by: string | null
          doctor_id: string
          from_mode: string | null
          id: string
          to_mode: string
        }
        ComputedFields: never
        Insert: {
          changed_at?: string
          changed_by?: string | null
          doctor_id: string
          from_mode?: string | null
          id?: string
          to_mode: string
        }
        Update: {
          changed_at?: string
          changed_by?: string | null
          doctor_id?: string
          from_mode?: string | null
          id?: string
          to_mode?: string
        }
        Relationships: [
          {
            foreignKeyName: "pharmacy_mode_change_log_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      pharmacy_ndps_day_close: {
        Row: {
          close_date: string
          closed_at: string
          closed_by: string | null
          closing_balance: number
          doctor_id: string
          id: string
          item_id: string
          opening_balance: number
        }
        ComputedFields: never
        Insert: {
          close_date: string
          closed_at?: string
          closed_by?: string | null
          closing_balance: number
          doctor_id: string
          id?: string
          item_id: string
          opening_balance: number
        }
        Update: {
          close_date?: string
          closed_at?: string
          closed_by?: string | null
          closing_balance?: number
          doctor_id?: string
          id?: string
          item_id?: string
          opening_balance?: number
        }
        Relationships: [
          {
            foreignKeyName: "pharmacy_ndps_day_close_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_ndps_day_close_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_catalog_v"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_ndps_day_close_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_ndps_day_close_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_stock_v"
            referencedColumns: ["item_id"]
          },
        ]
      }
      pharmacy_po_counters: {
        Row: {
          counter_type: string
          doctor_id: string
          next_number: number
        }
        ComputedFields: never
        Insert: {
          counter_type: string
          doctor_id: string
          next_number?: number
        }
        Update: {
          counter_type?: string
          doctor_id?: string
          next_number?: number
        }
        Relationships: [
          {
            foreignKeyName: "pharmacy_po_counters_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      pharmacy_po_lines: {
        Row: {
          id: string
          item_id: string
          ordered_qty: number
          po_id: string
          received_qty: number
          unit_cost: number
        }
        ComputedFields: never
        Insert: {
          id?: string
          item_id: string
          ordered_qty: number
          po_id: string
          received_qty?: number
          unit_cost: number
        }
        Update: {
          id?: string
          item_id?: string
          ordered_qty?: number
          po_id?: string
          received_qty?: number
          unit_cost?: number
        }
        Relationships: [
          {
            foreignKeyName: "pharmacy_po_lines_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_catalog_v"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_po_lines_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_po_lines_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_stock_v"
            referencedColumns: ["item_id"]
          },
          {
            foreignKeyName: "pharmacy_po_lines_po_id_fkey"
            columns: ["po_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_purchase_orders"
            referencedColumns: ["id"]
          },
        ]
      }
      pharmacy_purchase_orders: {
        Row: {
          closed_reason: string | null
          created_at: string
          created_by: string | null
          doctor_id: string
          expected_date: string | null
          id: string
          order_date: string
          po_number: string
          status: string
          supplier_id: string
        }
        ComputedFields: never
        Insert: {
          closed_reason?: string | null
          created_at?: string
          created_by?: string | null
          doctor_id: string
          expected_date?: string | null
          id?: string
          order_date?: string
          po_number: string
          status?: string
          supplier_id: string
        }
        Update: {
          closed_reason?: string | null
          created_at?: string
          created_by?: string | null
          doctor_id?: string
          expected_date?: string | null
          id?: string
          order_date?: string
          po_number?: string
          status?: string
          supplier_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pharmacy_purchase_orders_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_purchase_orders_supplier_id_fkey"
            columns: ["supplier_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_suppliers"
            referencedColumns: ["id"]
          },
        ]
      }
      pharmacy_recalls: {
        Row: {
          anonymous_sales: number
          batch_id: string | null
          batch_number: string
          created_at: string
          created_by: string | null
          doctor_id: string
          expiry_date: string | null
          id: string
          item_name: string
          note: string | null
          patients_notified: number
          reason_code: string
          sales_count: number
          stock_zeroed: number
          strength: string | null
          supplier_name: string | null
          unreachable_sales: number
        }
        ComputedFields: never
        Insert: {
          anonymous_sales?: number
          batch_id?: string | null
          batch_number: string
          created_at?: string
          created_by?: string | null
          doctor_id: string
          expiry_date?: string | null
          id?: string
          item_name: string
          note?: string | null
          patients_notified?: number
          reason_code: string
          sales_count?: number
          stock_zeroed?: number
          strength?: string | null
          supplier_name?: string | null
          unreachable_sales?: number
        }
        Update: {
          anonymous_sales?: number
          batch_id?: string | null
          batch_number?: string
          created_at?: string
          created_by?: string | null
          doctor_id?: string
          expiry_date?: string | null
          id?: string
          item_name?: string
          note?: string | null
          patients_notified?: number
          reason_code?: string
          sales_count?: number
          stock_zeroed?: number
          strength?: string | null
          supplier_name?: string | null
          unreachable_sales?: number
        }
        Relationships: [
          {
            foreignKeyName: "pharmacy_recalls_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_recalls_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_batches_v"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_recalls_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_sellable_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_recalls_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      pharmacy_sale_lines: {
        Row: {
          batch_id: string
          gst_rate: number
          id: string
          item_id: string
          line_total: number
          prescribed_name: string | null
          qty: number
          sale_id: string
          unit_price: number
        }
        ComputedFields: never
        Insert: {
          batch_id: string
          gst_rate: number
          id?: string
          item_id: string
          line_total: number
          prescribed_name?: string | null
          qty: number
          sale_id: string
          unit_price: number
        }
        Update: {
          batch_id?: string
          gst_rate?: number
          id?: string
          item_id?: string
          line_total?: number
          prescribed_name?: string | null
          qty?: number
          sale_id?: string
          unit_price?: number
        }
        Relationships: [
          {
            foreignKeyName: "pharmacy_sale_lines_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_sale_lines_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_batches_v"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_sale_lines_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_sellable_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_sale_lines_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_catalog_v"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_sale_lines_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_sale_lines_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_stock_v"
            referencedColumns: ["item_id"]
          },
          {
            foreignKeyName: "pharmacy_sale_lines_sale_id_fkey"
            columns: ["sale_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_sales"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_sale_lines_sale_id_fkey"
            columns: ["sale_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_schedule_k_register"
            referencedColumns: ["sale_id"]
          },
        ]
      }
      pharmacy_sales: {
        Row: {
          created_at: string
          created_by: string | null
          dispensing_mode: string | null
          doctor_id: string
          gst_amount: number
          id: string
          invoice_id: string | null
          label_number: number | null
          patient_address_snapshot: string | null
          patient_age_snapshot: number | null
          patient_gender_snapshot: string | null
          patient_id: string | null
          patient_name_snapshot: string | null
          payment_method: string | null
          payment_reference: string | null
          payment_status: string
          practitioner_id: string | null
          prescriber_address_snapshot: string | null
          prescriber_name_snapshot: string | null
          prescription_id: string | null
          sale_type: string
          total_amount: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          dispensing_mode?: string | null
          doctor_id: string
          gst_amount?: number
          id?: string
          invoice_id?: string | null
          label_number?: number | null
          patient_address_snapshot?: string | null
          patient_age_snapshot?: number | null
          patient_gender_snapshot?: string | null
          patient_id?: string | null
          patient_name_snapshot?: string | null
          payment_method?: string | null
          payment_reference?: string | null
          payment_status?: string
          practitioner_id?: string | null
          prescriber_address_snapshot?: string | null
          prescriber_name_snapshot?: string | null
          prescription_id?: string | null
          sale_type: string
          total_amount?: number
        }
        Update: {
          created_at?: string
          created_by?: string | null
          dispensing_mode?: string | null
          doctor_id?: string
          gst_amount?: number
          id?: string
          invoice_id?: string | null
          label_number?: number | null
          patient_address_snapshot?: string | null
          patient_age_snapshot?: number | null
          patient_gender_snapshot?: string | null
          patient_id?: string | null
          patient_name_snapshot?: string | null
          payment_method?: string | null
          payment_reference?: string | null
          payment_status?: string
          practitioner_id?: string | null
          prescriber_address_snapshot?: string | null
          prescriber_name_snapshot?: string | null
          prescription_id?: string | null
          sale_type?: string
          total_amount?: number
        }
        Relationships: [
          {
            foreignKeyName: "pharmacy_sales_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_sales_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_sales_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_sales_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients_with_doctors"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_sales_practitioner_id_fkey"
            columns: ["practitioner_id"]
            isOneToOne: false
            referencedRelation: "practitioners"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_sales_prescription_id_fkey"
            columns: ["prescription_id"]
            isOneToOne: false
            referencedRelation: "prescriptions"
            referencedColumns: ["id"]
          },
        ]
      }
      pharmacy_settings: {
        Row: {
          created_at: string
          dispensing_mode: string
          dispensing_mode_confirmed_at: string | null
          doctor_id: string
          migration_mode: boolean
          pharmacist_registration_expiry: string | null
          pharmacist_registration_number: string | null
          pharmacy_license_expiry: string | null
          pharmacy_license_number: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          dispensing_mode?: string
          dispensing_mode_confirmed_at?: string | null
          doctor_id: string
          migration_mode?: boolean
          pharmacist_registration_expiry?: string | null
          pharmacist_registration_number?: string | null
          pharmacy_license_expiry?: string | null
          pharmacy_license_number?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          dispensing_mode?: string
          dispensing_mode_confirmed_at?: string | null
          doctor_id?: string
          migration_mode?: boolean
          pharmacist_registration_expiry?: string | null
          pharmacist_registration_number?: string | null
          pharmacy_license_expiry?: string | null
          pharmacy_license_number?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "pharmacy_settings_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      pharmacy_stock_movements: {
        Row: {
          batch_id: string
          created_at: string
          created_by: string | null
          doctor_id: string
          id: string
          item_id: string
          movement_type: string
          qty_delta: number
          reason: string | null
          reference_id: string | null
          reference_table: string | null
        }
        ComputedFields: never
        Insert: {
          batch_id: string
          created_at?: string
          created_by?: string | null
          doctor_id: string
          id?: string
          item_id: string
          movement_type: string
          qty_delta: number
          reason?: string | null
          reference_id?: string | null
          reference_table?: string | null
        }
        Update: {
          batch_id?: string
          created_at?: string
          created_by?: string | null
          doctor_id?: string
          id?: string
          item_id?: string
          movement_type?: string
          qty_delta?: number
          reason?: string | null
          reference_id?: string | null
          reference_table?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "pharmacy_stock_movements_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_stock_movements_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_batches_v"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_stock_movements_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_sellable_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_stock_movements_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_stock_movements_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_catalog_v"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_stock_movements_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_stock_movements_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_stock_v"
            referencedColumns: ["item_id"]
          },
        ]
      }
      pharmacy_suppliers: {
        Row: {
          address: string | null
          contact_person: string | null
          created_at: string
          credit_days: number | null
          doctor_id: string
          drug_licence_no: string | null
          email: string | null
          gstin: string | null
          id: string
          is_active: boolean
          name: string
          notes: string | null
          phone: string | null
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          contact_person?: string | null
          created_at?: string
          credit_days?: number | null
          doctor_id: string
          drug_licence_no?: string | null
          email?: string | null
          gstin?: string | null
          id?: string
          is_active?: boolean
          name: string
          notes?: string | null
          phone?: string | null
        }
        Update: {
          address?: string | null
          contact_person?: string | null
          created_at?: string
          credit_days?: number | null
          doctor_id?: string
          drug_licence_no?: string | null
          email?: string | null
          gstin?: string | null
          id?: string
          is_active?: boolean
          name?: string
          notes?: string | null
          phone?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "pharmacy_suppliers_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      plan_request_events: {
        Row: {
          actor_id: string | null
          created_at: string
          details: Json | null
          doctor_id: string
          event: string
          id: string
          request_id: string | null
        }
        ComputedFields: never
        Insert: {
          actor_id?: string | null
          created_at?: string
          details?: Json | null
          doctor_id: string
          event: string
          id?: string
          request_id?: string | null
        }
        Update: {
          actor_id?: string | null
          created_at?: string
          details?: Json | null
          doctor_id?: string
          event?: string
          id?: string
          request_id?: string | null
        }
        Relationships: []
      }
      plan_requests: {
        Row: {
          add_features: string[]
          approved_appointments_limit: number | null
          approved_features: string[] | null
          approved_price: number | null
          base_tier: string
          created_at: string
          decided_at: string | null
          doctor_id: string
          doctor_note: string | null
          id: string
          remove_features: string[]
          requested_appointments_limit: number | null
          requested_social_marketing: boolean
          reviewer_id: string | null
          reviewer_note: string | null
          status: string
          valid_from: string | null
          valid_until: string | null
        }
        ComputedFields: never
        Insert: {
          add_features?: string[]
          approved_appointments_limit?: number | null
          approved_features?: string[] | null
          approved_price?: number | null
          base_tier: string
          created_at?: string
          decided_at?: string | null
          doctor_id: string
          doctor_note?: string | null
          id?: string
          remove_features?: string[]
          requested_appointments_limit?: number | null
          requested_social_marketing?: boolean
          reviewer_id?: string | null
          reviewer_note?: string | null
          status?: string
          valid_from?: string | null
          valid_until?: string | null
        }
        Update: {
          add_features?: string[]
          approved_appointments_limit?: number | null
          approved_features?: string[] | null
          approved_price?: number | null
          base_tier?: string
          created_at?: string
          decided_at?: string | null
          doctor_id?: string
          doctor_note?: string | null
          id?: string
          remove_features?: string[]
          requested_appointments_limit?: number | null
          requested_social_marketing?: boolean
          reviewer_id?: string | null
          reviewer_note?: string | null
          status?: string
          valid_from?: string | null
          valid_until?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "plan_requests_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      plan_upgrade_payments: {
        Row: {
          amount: number
          billing_period: string
          campaign_id: string | null
          created_at: string
          currency: string
          discount_amount: number
          discount_source: string | null
          doctor_id: string
          from_tier: string
          gateway: string | null
          id: string
          is_mock: boolean
          kind: string
          list_amount: number | null
          needs_refund: boolean
          needs_refund_reason: string | null
          period_end: string | null
          period_start: string | null
          raw_response: Json | null
          razorpay_order_id: string | null
          razorpay_payment_id: string | null
          razorpay_signature: string | null
          reward_id: string | null
          seats_quantity: number | null
          status: Database["public"]["Enums"]["payment_txn_status"]
          target_tier: string
          unit_price: number | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          billing_period?: string
          campaign_id?: string | null
          created_at?: string
          currency?: string
          discount_amount?: number
          discount_source?: string | null
          doctor_id: string
          from_tier: string
          gateway?: string | null
          id?: string
          is_mock?: boolean
          kind?: string
          list_amount?: number | null
          needs_refund?: boolean
          needs_refund_reason?: string | null
          period_end?: string | null
          period_start?: string | null
          raw_response?: Json | null
          razorpay_order_id?: string | null
          razorpay_payment_id?: string | null
          razorpay_signature?: string | null
          reward_id?: string | null
          seats_quantity?: number | null
          status?: Database["public"]["Enums"]["payment_txn_status"]
          target_tier: string
          unit_price?: number | null
          updated_at?: string
        }
        Update: {
          amount?: number
          billing_period?: string
          campaign_id?: string | null
          created_at?: string
          currency?: string
          discount_amount?: number
          discount_source?: string | null
          doctor_id?: string
          from_tier?: string
          gateway?: string | null
          id?: string
          is_mock?: boolean
          kind?: string
          list_amount?: number | null
          needs_refund?: boolean
          needs_refund_reason?: string | null
          period_end?: string | null
          period_start?: string | null
          raw_response?: Json | null
          razorpay_order_id?: string | null
          razorpay_payment_id?: string | null
          razorpay_signature?: string | null
          reward_id?: string | null
          seats_quantity?: number | null
          status?: Database["public"]["Enums"]["payment_txn_status"]
          target_tier?: string
          unit_price?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "plan_upgrade_payments_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "discount_campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "plan_upgrade_payments_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "plan_upgrade_payments_reward_id_fkey"
            columns: ["reward_id"]
            isOneToOne: false
            referencedRelation: "referral_rewards"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_settings: {
        Row: {
          key: string
          updated_at: string
          value: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          key: string
          updated_at?: string
          value: NonNullable<Json>
        }
        Update: {
          key?: string
          updated_at?: string
          value?: NonNullable<Json>
        }
        Relationships: []
      }
      practitioners: {
        Row: {
          bio: string | null
          consultation_fee: number | null
          created_at: string
          directory_listed: boolean
          display_name: string
          doctor_id: string
          experience_years: number | null
          hpr_id: string | null
          id: string
          is_active: boolean
          is_bookable: boolean
          is_primary: boolean
          online_booking: boolean
          photo_url: string | null
          qualifications: string | null
          registration_number: string | null
          signature_url: string | null
          slot_duration_minutes: number | null
          slug: string
          sort_order: number
          specialization: string | null
          updated_at: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          bio?: string | null
          consultation_fee?: number | null
          created_at?: string
          directory_listed?: boolean
          display_name: string
          doctor_id: string
          experience_years?: number | null
          hpr_id?: string | null
          id?: string
          is_active?: boolean
          is_bookable?: boolean
          is_primary?: boolean
          online_booking?: boolean
          photo_url?: string | null
          qualifications?: string | null
          registration_number?: string | null
          signature_url?: string | null
          slot_duration_minutes?: number | null
          slug: string
          sort_order?: number
          specialization?: string | null
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          bio?: string | null
          consultation_fee?: number | null
          created_at?: string
          directory_listed?: boolean
          display_name?: string
          doctor_id?: string
          experience_years?: number | null
          hpr_id?: string | null
          id?: string
          is_active?: boolean
          is_bookable?: boolean
          is_primary?: boolean
          online_booking?: boolean
          photo_url?: string | null
          qualifications?: string | null
          registration_number?: string | null
          signature_url?: string | null
          slot_duration_minutes?: number | null
          slug?: string
          sort_order?: number
          specialization?: string | null
          updated_at?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "practitioners_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      prescription_shares: {
        Row: {
          channel: string
          created_at: string
          created_by: string | null
          doctor_id: string
          expires_at: string
          first_viewed_at: string | null
          id: string
          last_viewed_at: string | null
          prescription_id: string
          revoked_at: string | null
          token_hash: string
          view_count: number
        }
        ComputedFields: never
        Insert: {
          channel?: string
          created_at?: string
          created_by?: string | null
          doctor_id: string
          expires_at?: string
          first_viewed_at?: string | null
          id?: string
          last_viewed_at?: string | null
          prescription_id: string
          revoked_at?: string | null
          token_hash: string
          view_count?: number
        }
        Update: {
          channel?: string
          created_at?: string
          created_by?: string | null
          doctor_id?: string
          expires_at?: string
          first_viewed_at?: string | null
          id?: string
          last_viewed_at?: string | null
          prescription_id?: string
          revoked_at?: string | null
          token_hash?: string
          view_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "prescription_shares_prescription_id_fkey"
            columns: ["prescription_id"]
            isOneToOne: false
            referencedRelation: "prescriptions"
            referencedColumns: ["id"]
          },
        ]
      }
      prescription_templates: {
        Row: {
          config: NonNullable<Json>
          created_at: string
          created_by: string | null
          doctor_id: string
          id: string
          is_default: boolean
          name: string
          practitioner_id: string | null
          preset: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          config: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          doctor_id: string
          id?: string
          is_default?: boolean
          name: string
          practitioner_id?: string | null
          preset?: string | null
          updated_at?: string
        }
        Update: {
          config?: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          doctor_id?: string
          id?: string
          is_default?: boolean
          name?: string
          practitioner_id?: string | null
          preset?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "prescription_templates_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "prescription_templates_practitioner_fk"
            columns: ["practitioner_id", "doctor_id"]
            isOneToOne: false
            referencedRelation: "practitioners"
            referencedColumns: ["id", "doctor_id"]
          },
        ]
      }
      prescription_versions: {
        Row: {
          changed_by: string | null
          created_at: string
          doctor_id: string
          id: string
          prescription_id: string
          reason: string
          snapshot: NonNullable<Json>
          version: number
        }
        ComputedFields: never
        Insert: {
          changed_by?: string | null
          created_at?: string
          doctor_id: string
          id?: string
          prescription_id: string
          reason: string
          snapshot: NonNullable<Json>
          version: number
        }
        Update: {
          changed_by?: string | null
          created_at?: string
          doctor_id?: string
          id?: string
          prescription_id?: string
          reason?: string
          snapshot?: NonNullable<Json>
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "prescription_versions_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "prescription_versions_prescription_id_fkey"
            columns: ["prescription_id"]
            isOneToOne: false
            referencedRelation: "prescriptions"
            referencedColumns: ["id"]
          },
        ]
      }
      prescriptions: {
        Row: {
          advice: string | null
          appointment_id: string | null
          consult_mode: string | null
          created_at: string
          created_by: string | null
          date: string
          diagnosis: string | null
          diet_advice: string | null
          doctor_id: string
          extra: NonNullable<Json>
          follow_up_date: string | null
          follow_up_instructions: string | null
          id: string
          issued_at: string | null
          issued_by: string | null
          lifestyle_advice: string | null
          medications: string | null
          medicines: NonNullable<Json>
          notes: string | null
          patient_age: number | null
          patient_id: string | null
          patient_name: string
          patient_weight: number | null
          practitioner_id: string
          safety: NonNullable<Json>
          template_id: string | null
          template_snapshot: Json | null
          verify_code: string | null
          version: number
          visit_id: string | null
        }
        ComputedFields: never
        Insert: {
          advice?: string | null
          appointment_id?: string | null
          consult_mode?: string | null
          created_at?: string
          created_by?: string | null
          date?: string
          diagnosis?: string | null
          diet_advice?: string | null
          doctor_id: string
          extra?: NonNullable<Json>
          follow_up_date?: string | null
          follow_up_instructions?: string | null
          id?: string
          issued_at?: string | null
          issued_by?: string | null
          lifestyle_advice?: string | null
          medications?: string | null
          medicines?: NonNullable<Json>
          notes?: string | null
          patient_age?: number | null
          patient_id?: string | null
          patient_name: string
          patient_weight?: number | null
          practitioner_id?: string
          safety?: NonNullable<Json>
          template_id?: string | null
          template_snapshot?: Json | null
          verify_code?: string | null
          version?: number
          visit_id?: string | null
        }
        Update: {
          advice?: string | null
          appointment_id?: string | null
          consult_mode?: string | null
          created_at?: string
          created_by?: string | null
          date?: string
          diagnosis?: string | null
          diet_advice?: string | null
          doctor_id?: string
          extra?: NonNullable<Json>
          follow_up_date?: string | null
          follow_up_instructions?: string | null
          id?: string
          issued_at?: string | null
          issued_by?: string | null
          lifestyle_advice?: string | null
          medications?: string | null
          medicines?: NonNullable<Json>
          notes?: string | null
          patient_age?: number | null
          patient_id?: string | null
          patient_name?: string
          patient_weight?: number | null
          practitioner_id?: string
          safety?: NonNullable<Json>
          template_id?: string | null
          template_snapshot?: Json | null
          verify_code?: string | null
          version?: number
          visit_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "prescriptions_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "prescriptions_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "prescriptions_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients_with_doctors"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "prescriptions_practitioner_fk"
            columns: ["practitioner_id", "doctor_id"]
            isOneToOne: false
            referencedRelation: "practitioners"
            referencedColumns: ["id", "doctor_id"]
          },
          {
            foreignKeyName: "prescriptions_template_fk"
            columns: ["template_id"]
            isOneToOne: false
            referencedRelation: "prescription_templates"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "prescriptions_visit_id_fkey"
            columns: ["visit_id"]
            isOneToOne: false
            referencedRelation: "patient_visits"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          address: string | null
          bio: string | null
          city: string | null
          clinic_email: string | null
          clinic_name: string | null
          commission_percent: number | null
          consultation_fee: number
          created_at: string
          custom_plan_price: number | null
          directory_listed: boolean
          experience_years: number | null
          full_name: string | null
          google_maps_url: string | null
          gst_registered: boolean
          gstin: string | null
          id: string
          locality: string | null
          medical_council: string | null
          mr_referred_at: string | null
          onboarding_completed: boolean
          phone: string | null
          pincode: string | null
          plan_billing_period: string
          plan_end: string | null
          plan_status: Database["public"]["Enums"]["plan_status"]
          plan_tier: string
          profile_photo_url: string | null
          qualifications: string | null
          razorpay_account_id: string | null
          razorpay_account_status: string
          razorpay_last_synced_at: string | null
          razorpay_onboarding_error: string | null
          razorpay_payment_enabled: boolean
          razorpay_product_id: string | null
          razorpay_stakeholder_id: string | null
          referral_code: string | null
          referred_at: string | null
          referred_by: string | null
          referred_by_mr_id: string | null
          registration_number: string | null
          signature_url: string | null
          slug: string | null
          slug_locked: boolean
          specialization: string | null
          state: string | null
          trial_end: string | null
          trial_start: string
          updated_at: string
          verification_status: string
          verified_at: string | null
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          bio?: string | null
          city?: string | null
          clinic_email?: string | null
          clinic_name?: string | null
          commission_percent?: number | null
          consultation_fee?: number
          created_at?: string
          custom_plan_price?: number | null
          directory_listed?: boolean
          experience_years?: number | null
          full_name?: string | null
          google_maps_url?: string | null
          gst_registered?: boolean
          gstin?: string | null
          id: string
          locality?: string | null
          medical_council?: string | null
          mr_referred_at?: string | null
          onboarding_completed?: boolean
          phone?: string | null
          pincode?: string | null
          plan_billing_period?: string
          plan_end?: string | null
          plan_status?: Database["public"]["Enums"]["plan_status"]
          plan_tier?: string
          profile_photo_url?: string | null
          qualifications?: string | null
          razorpay_account_id?: string | null
          razorpay_account_status?: string
          razorpay_last_synced_at?: string | null
          razorpay_onboarding_error?: string | null
          razorpay_payment_enabled?: boolean
          razorpay_product_id?: string | null
          razorpay_stakeholder_id?: string | null
          referral_code?: string | null
          referred_at?: string | null
          referred_by?: string | null
          referred_by_mr_id?: string | null
          registration_number?: string | null
          signature_url?: string | null
          slug?: string | null
          slug_locked?: boolean
          specialization?: string | null
          state?: string | null
          trial_end?: string | null
          trial_start?: string
          updated_at?: string
          verification_status?: string
          verified_at?: string | null
        }
        Update: {
          address?: string | null
          bio?: string | null
          city?: string | null
          clinic_email?: string | null
          clinic_name?: string | null
          commission_percent?: number | null
          consultation_fee?: number
          created_at?: string
          custom_plan_price?: number | null
          directory_listed?: boolean
          experience_years?: number | null
          full_name?: string | null
          google_maps_url?: string | null
          gst_registered?: boolean
          gstin?: string | null
          id?: string
          locality?: string | null
          medical_council?: string | null
          mr_referred_at?: string | null
          onboarding_completed?: boolean
          phone?: string | null
          pincode?: string | null
          plan_billing_period?: string
          plan_end?: string | null
          plan_status?: Database["public"]["Enums"]["plan_status"]
          plan_tier?: string
          profile_photo_url?: string | null
          qualifications?: string | null
          razorpay_account_id?: string | null
          razorpay_account_status?: string
          razorpay_last_synced_at?: string | null
          razorpay_onboarding_error?: string | null
          razorpay_payment_enabled?: boolean
          razorpay_product_id?: string | null
          razorpay_stakeholder_id?: string | null
          referral_code?: string | null
          referred_at?: string | null
          referred_by?: string | null
          referred_by_mr_id?: string | null
          registration_number?: string | null
          signature_url?: string | null
          slug?: string | null
          slug_locked?: boolean
          specialization?: string | null
          state?: string | null
          trial_end?: string | null
          trial_start?: string
          updated_at?: string
          verification_status?: string
          verified_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "profiles_referred_by_fkey"
            columns: ["referred_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profiles_referred_by_mr_id_fkey"
            columns: ["referred_by_mr_id"]
            isOneToOne: false
            referencedRelation: "mr_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      queue_events: {
        Row: {
          action: string
          actor_id: string | null
          appointment_id: string | null
          created_at: string
          doctor_id: string
          id: string
          reason: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id?: string | null
          appointment_id?: string | null
          created_at?: string
          doctor_id: string
          id?: string
          reason?: string | null
        }
        Update: {
          action?: string
          actor_id?: string | null
          appointment_id?: string | null
          created_at?: string
          doctor_id?: string
          id?: string
          reason?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "queue_events_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      rate_limit_buckets: {
        Row: {
          count: number
          key: string
          window_start: string
        }
        ComputedFields: never
        Insert: {
          count?: number
          key: string
          window_start: string
        }
        Update: {
          count?: number
          key?: string
          window_start?: string
        }
        Relationships: []
      }
      referral_rewards: {
        Row: {
          created_at: string
          expires_at: string
          id: string
          kind: string
          percent: number
          referral_id: string
          referrer_id: string
          status: string
          updated_at: string
          used_payment_id: string | null
          void_reason: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          expires_at: string
          id?: string
          kind?: string
          percent: number
          referral_id: string
          referrer_id: string
          status?: string
          updated_at?: string
          used_payment_id?: string | null
          void_reason?: string | null
        }
        Update: {
          created_at?: string
          expires_at?: string
          id?: string
          kind?: string
          percent?: number
          referral_id?: string
          referrer_id?: string
          status?: string
          updated_at?: string
          used_payment_id?: string | null
          void_reason?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "referral_rewards_referral_id_fkey"
            columns: ["referral_id"]
            isOneToOne: false
            referencedRelation: "referrals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "referral_rewards_referrer_id_fkey"
            columns: ["referrer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "referral_rewards_used_payment_id_fkey"
            columns: ["used_payment_id"]
            isOneToOne: false
            referencedRelation: "plan_upgrade_payments"
            referencedColumns: ["id"]
          },
        ]
      }
      referrals: {
        Row: {
          created_at: string
          id: string
          qualified_at: string | null
          qualifying_payment_id: string | null
          referred_id: string
          referrer_id: string
          reject_reason: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          qualified_at?: string | null
          qualifying_payment_id?: string | null
          referred_id: string
          referrer_id: string
          reject_reason?: string | null
          status?: string
        }
        Update: {
          created_at?: string
          id?: string
          qualified_at?: string | null
          qualifying_payment_id?: string | null
          referred_id?: string
          referrer_id?: string
          reject_reason?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "referrals_qualifying_payment_id_fkey"
            columns: ["qualifying_payment_id"]
            isOneToOne: false
            referencedRelation: "plan_upgrade_payments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "referrals_referred_id_fkey"
            columns: ["referred_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "referrals_referrer_id_fkey"
            columns: ["referrer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      reviews: {
        Row: {
          created_at: string
          doctor_id: string
          id: string
          is_pinned: boolean
          is_verified: boolean
          is_visible: boolean
          patient_name: string
          practitioner_id: string | null
          rating: number
          review_text: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          doctor_id: string
          id?: string
          is_pinned?: boolean
          is_verified?: boolean
          is_visible?: boolean
          patient_name: string
          practitioner_id?: string | null
          rating: number
          review_text?: string | null
        }
        Update: {
          created_at?: string
          doctor_id?: string
          id?: string
          is_pinned?: boolean
          is_verified?: boolean
          is_visible?: boolean
          patient_name?: string
          practitioner_id?: string | null
          rating?: number
          review_text?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "reviews_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reviews_practitioner_id_fkey"
            columns: ["practitioner_id"]
            isOneToOne: false
            referencedRelation: "practitioners"
            referencedColumns: ["id"]
          },
        ]
      }
      rx_favorites: {
        Row: {
          created_at: string
          created_by: string | null
          doctor_id: string
          id: string
          label: string
          last_used_at: string | null
          line: NonNullable<Json>
          practitioner_id: string | null
          use_count: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          doctor_id: string
          id?: string
          label: string
          last_used_at?: string | null
          line: NonNullable<Json>
          practitioner_id?: string | null
          use_count?: number
        }
        Update: {
          created_at?: string
          created_by?: string | null
          doctor_id?: string
          id?: string
          label?: string
          last_used_at?: string | null
          line?: NonNullable<Json>
          practitioner_id?: string | null
          use_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "rx_favorites_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "rx_favorites_practitioner_fk"
            columns: ["practitioner_id", "doctor_id"]
            isOneToOne: false
            referencedRelation: "practitioners"
            referencedColumns: ["id", "doctor_id"]
          },
        ]
      }
      rx_sets: {
        Row: {
          created_at: string
          created_by: string | null
          diagnosis_tags: string[]
          doctor_id: string
          id: string
          last_used_at: string | null
          name: string
          payload: NonNullable<Json>
          practitioner_id: string | null
          updated_at: string
          use_count: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          diagnosis_tags?: string[]
          doctor_id: string
          id?: string
          last_used_at?: string | null
          name: string
          payload: NonNullable<Json>
          practitioner_id?: string | null
          updated_at?: string
          use_count?: number
        }
        Update: {
          created_at?: string
          created_by?: string | null
          diagnosis_tags?: string[]
          doctor_id?: string
          id?: string
          last_used_at?: string | null
          name?: string
          payload?: NonNullable<Json>
          practitioner_id?: string | null
          updated_at?: string
          use_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "rx_sets_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "rx_sets_practitioner_fk"
            columns: ["practitioner_id", "doctor_id"]
            isOneToOne: false
            referencedRelation: "practitioners"
            referencedColumns: ["id", "doctor_id"]
          },
        ]
      }
      service_practitioners: {
        Row: {
          created_at: string
          doctor_id: string
          practitioner_id: string
          service_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          doctor_id: string
          practitioner_id: string
          service_id: string
        }
        Update: {
          created_at?: string
          doctor_id?: string
          practitioner_id?: string
          service_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "service_practitioners_practitioner_id_doctor_id_fkey"
            columns: ["practitioner_id", "doctor_id"]
            isOneToOne: false
            referencedRelation: "practitioners"
            referencedColumns: ["id", "doctor_id"]
          },
          {
            foreignKeyName: "service_practitioners_service_id_doctor_id_fkey"
            columns: ["service_id", "doctor_id"]
            isOneToOne: false
            referencedRelation: "services"
            referencedColumns: ["id", "doctor_id"]
          },
        ]
      }
      services: {
        Row: {
          active: boolean
          created_at: string
          description: string | null
          doctor_id: string
          duration: number | null
          id: string
          name: string
          price: number
          sort_order: number
          type: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          description?: string | null
          doctor_id: string
          duration?: number | null
          id?: string
          name: string
          price?: number
          sort_order?: number
          type?: string
          updated_at?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          description?: string | null
          doctor_id?: string
          duration?: number | null
          id?: string
          name?: string
          price?: number
          sort_order?: number
          type?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "services_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      settlements: {
        Row: {
          amount: number
          created_at: string
          fee: number | null
          id: string
          processed_at: string | null
          razorpay_settlement_id: string | null
          status: string
          tax: number | null
          transfer_id: string
          updated_at: string
          utr: string | null
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string
          fee?: number | null
          id?: string
          processed_at?: string | null
          razorpay_settlement_id?: string | null
          status?: string
          tax?: number | null
          transfer_id: string
          updated_at?: string
          utr?: string | null
        }
        Update: {
          amount?: number
          created_at?: string
          fee?: number | null
          id?: string
          processed_at?: string | null
          razorpay_settlement_id?: string | null
          status?: string
          tax?: number | null
          transfer_id?: string
          updated_at?: string
          utr?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "settlements_transfer_id_fkey"
            columns: ["transfer_id"]
            isOneToOne: false
            referencedRelation: "transfers"
            referencedColumns: ["id"]
          },
        ]
      }
      slug_history: {
        Row: {
          created_at: string
          doctor_id: string
          id: string
          old_slug: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          doctor_id: string
          id?: string
          old_slug: string
        }
        Update: {
          created_at?: string
          doctor_id?: string
          id?: string
          old_slug?: string
        }
        Relationships: [
          {
            foreignKeyName: "slug_history_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_members: {
        Row: {
          created_at: string
          created_by: string
          doctor_id: string
          id: string
          last_login_at: string | null
          permissions: NonNullable<Json>
          phone: string
          practitioner_id: string | null
          role: string
          staff_name: string
          status: string
          updated_at: string
          username: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by: string
          doctor_id: string
          id: string
          last_login_at?: string | null
          permissions?: NonNullable<Json>
          phone: string
          practitioner_id?: string | null
          role?: string
          staff_name: string
          status?: string
          updated_at?: string
          username: string
        }
        Update: {
          created_at?: string
          created_by?: string
          doctor_id?: string
          id?: string
          last_login_at?: string | null
          permissions?: NonNullable<Json>
          phone?: string
          practitioner_id?: string | null
          role?: string
          staff_name?: string
          status?: string
          updated_at?: string
          username?: string
        }
        Relationships: [
          {
            foreignKeyName: "staff_members_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_members_practitioner_fk"
            columns: ["practitioner_id", "doctor_id"]
            isOneToOne: false
            referencedRelation: "practitioners"
            referencedColumns: ["id", "doctor_id"]
          },
        ]
      }
      superadmin_team_members: {
        Row: {
          created_at: string
          created_by: string
          id: string
          last_login_at: string | null
          name: string
          permissions: NonNullable<Json>
          phone: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by: string
          id: string
          last_login_at?: string | null
          name: string
          permissions?: NonNullable<Json>
          phone: string
          status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string
          id?: string
          last_login_at?: string | null
          name?: string
          permissions?: NonNullable<Json>
          phone?: string
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      support_tickets: {
        Row: {
          assigned_to: string | null
          category: string | null
          created_at: string
          description: string | null
          doctor_id: string | null
          id: string
          metadata: Json | null
          mr_id: string | null
          notes: string | null
          priority: string
          replied_at: string | null
          replied_by: string | null
          reply: string | null
          status: string
          subject: string
          submitted_by_name: string
          submitted_by_user_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          assigned_to?: string | null
          category?: string | null
          created_at?: string
          description?: string | null
          doctor_id?: string | null
          id?: string
          metadata?: Json | null
          mr_id?: string | null
          notes?: string | null
          priority?: string
          replied_at?: string | null
          replied_by?: string | null
          reply?: string | null
          status?: string
          subject: string
          submitted_by_name?: string
          submitted_by_user_id?: string | null
          updated_at?: string
        }
        Update: {
          assigned_to?: string | null
          category?: string | null
          created_at?: string
          description?: string | null
          doctor_id?: string | null
          id?: string
          metadata?: Json | null
          mr_id?: string | null
          notes?: string | null
          priority?: string
          replied_at?: string | null
          replied_by?: string | null
          reply?: string | null
          status?: string
          subject?: string
          submitted_by_name?: string
          submitted_by_user_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "support_tickets_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "support_tickets_mr_id_fkey"
            columns: ["mr_id"]
            isOneToOne: false
            referencedRelation: "mr_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      token_lookup_attempts: {
        Row: {
          doctor_id: string
          failures: number
          phone: string
          window_start: string
        }
        ComputedFields: never
        Insert: {
          doctor_id: string
          failures?: number
          phone: string
          window_start?: string
        }
        Update: {
          doctor_id?: string
          failures?: number
          phone?: string
          window_start?: string
        }
        Relationships: []
      }
      transfers: {
        Row: {
          amount: number
          appointment_id: string | null
          commission_amount: number | null
          commission_percent: number | null
          created_at: string
          currency: string
          doctor_id: string
          error: string | null
          gross_amount: number | null
          id: string
          is_mock: boolean
          payment_id: string
          processed_at: string | null
          razorpay_account_id: string
          razorpay_transfer_id: string | null
          reversed_at: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          appointment_id?: string | null
          commission_amount?: number | null
          commission_percent?: number | null
          created_at?: string
          currency?: string
          doctor_id: string
          error?: string | null
          gross_amount?: number | null
          id?: string
          is_mock?: boolean
          payment_id: string
          processed_at?: string | null
          razorpay_account_id: string
          razorpay_transfer_id?: string | null
          reversed_at?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          amount?: number
          appointment_id?: string | null
          commission_amount?: number | null
          commission_percent?: number | null
          created_at?: string
          currency?: string
          doctor_id?: string
          error?: string | null
          gross_amount?: number | null
          id?: string
          is_mock?: boolean
          payment_id?: string
          processed_at?: string | null
          razorpay_account_id?: string
          razorpay_transfer_id?: string | null
          reversed_at?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "transfers_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transfers_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transfers_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "payments"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      webhook_events: {
        Row: {
          created_at: string
          error: string | null
          event_type: string
          id: string
          payload: Json | null
          processed_at: string | null
          razorpay_event_id: string
          status: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          error?: string | null
          event_type: string
          id?: string
          payload?: Json | null
          processed_at?: string | null
          razorpay_event_id: string
          status?: string
        }
        Update: {
          created_at?: string
          error?: string | null
          event_type?: string
          id?: string
          payload?: Json | null
          processed_at?: string | null
          razorpay_event_id?: string
          status?: string
        }
        Relationships: []
      }
      website_settings: {
        Row: {
          about_photo_url: string | null
          auto_confirm: boolean
          blog_auto_enabled: boolean
          booking_advance_days: number
          buffer_minutes: number
          cancellation_cutoff_hours: number
          clinic_about: string | null
          clinical_visibility: string
          created_at: string
          doctor_id: string
          doctors_subtitle: string | null
          doctors_title: string | null
          google_analytics_id: string | null
          hero_description: string
          hero_directions_label: string
          hero_headline_line1: string
          hero_headline_line2: string
          hero_hours_label: string
          hero_location_label: string
          hero_photo_url: string | null
          hero_primary_button_label: string
          hero_secondary_button_label: string
          hero_stat_icon: string
          hero_stat_text: string
          id: string
          logo_url: string | null
          max_per_slot: number
          online_duration: number | null
          online_fee: number | null
          payment_gateway_enabled: boolean
          razorpay_key_id: string | null
          require_payment: boolean
          seo_description: string | null
          seo_keywords: string | null
          seo_title: string | null
          show_about: boolean
          show_blog: boolean
          show_clinic_details: boolean
          show_doctor_earnings: boolean
          show_doctors: boolean
          show_gallery: boolean
          show_hero_stat_badge: boolean
          show_online_consultation: boolean
          show_packages: boolean
          show_quick_stats: boolean
          show_reviews: boolean
          show_services: boolean
          slot_duration_minutes: number
          social_facebook: string | null
          social_instagram: string | null
          social_linkedin: string | null
          social_youtube: string | null
          theme: string
          updated_at: string
          video_provider: string | null
          whatsapp_message: string | null
          whatsapp_number: string | null
        }
        ComputedFields: never
        Insert: {
          about_photo_url?: string | null
          auto_confirm?: boolean
          blog_auto_enabled?: boolean
          booking_advance_days?: number
          buffer_minutes?: number
          cancellation_cutoff_hours?: number
          clinic_about?: string | null
          clinical_visibility?: string
          created_at?: string
          doctor_id: string
          doctors_subtitle?: string | null
          doctors_title?: string | null
          google_analytics_id?: string | null
          hero_description?: string
          hero_directions_label?: string
          hero_headline_line1?: string
          hero_headline_line2?: string
          hero_hours_label?: string
          hero_location_label?: string
          hero_photo_url?: string | null
          hero_primary_button_label?: string
          hero_secondary_button_label?: string
          hero_stat_icon?: string
          hero_stat_text?: string
          id?: string
          logo_url?: string | null
          max_per_slot?: number
          online_duration?: number | null
          online_fee?: number | null
          payment_gateway_enabled?: boolean
          razorpay_key_id?: string | null
          require_payment?: boolean
          seo_description?: string | null
          seo_keywords?: string | null
          seo_title?: string | null
          show_about?: boolean
          show_blog?: boolean
          show_clinic_details?: boolean
          show_doctor_earnings?: boolean
          show_doctors?: boolean
          show_gallery?: boolean
          show_hero_stat_badge?: boolean
          show_online_consultation?: boolean
          show_packages?: boolean
          show_quick_stats?: boolean
          show_reviews?: boolean
          show_services?: boolean
          slot_duration_minutes?: number
          social_facebook?: string | null
          social_instagram?: string | null
          social_linkedin?: string | null
          social_youtube?: string | null
          theme?: string
          updated_at?: string
          video_provider?: string | null
          whatsapp_message?: string | null
          whatsapp_number?: string | null
        }
        Update: {
          about_photo_url?: string | null
          auto_confirm?: boolean
          blog_auto_enabled?: boolean
          booking_advance_days?: number
          buffer_minutes?: number
          cancellation_cutoff_hours?: number
          clinic_about?: string | null
          clinical_visibility?: string
          created_at?: string
          doctor_id?: string
          doctors_subtitle?: string | null
          doctors_title?: string | null
          google_analytics_id?: string | null
          hero_description?: string
          hero_directions_label?: string
          hero_headline_line1?: string
          hero_headline_line2?: string
          hero_hours_label?: string
          hero_location_label?: string
          hero_photo_url?: string | null
          hero_primary_button_label?: string
          hero_secondary_button_label?: string
          hero_stat_icon?: string
          hero_stat_text?: string
          id?: string
          logo_url?: string | null
          max_per_slot?: number
          online_duration?: number | null
          online_fee?: number | null
          payment_gateway_enabled?: boolean
          razorpay_key_id?: string | null
          require_payment?: boolean
          seo_description?: string | null
          seo_keywords?: string | null
          seo_title?: string | null
          show_about?: boolean
          show_blog?: boolean
          show_clinic_details?: boolean
          show_doctor_earnings?: boolean
          show_doctors?: boolean
          show_gallery?: boolean
          show_hero_stat_badge?: boolean
          show_online_consultation?: boolean
          show_packages?: boolean
          show_quick_stats?: boolean
          show_reviews?: boolean
          show_services?: boolean
          slot_duration_minutes?: number
          social_facebook?: string | null
          social_instagram?: string | null
          social_linkedin?: string | null
          social_youtube?: string | null
          theme?: string
          updated_at?: string
          video_provider?: string | null
          whatsapp_message?: string | null
          whatsapp_number?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "website_settings_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_outbox: {
        Row: {
          appointment_id: string | null
          attempts: number
          created_at: string
          dedupe_key: string
          doctor_id: string
          id: string
          last_error: string | null
          payload: NonNullable<Json>
          processed_at: string | null
          run_after: string
          status: string
          template_name: string
        }
        ComputedFields: never
        Insert: {
          appointment_id?: string | null
          attempts?: number
          created_at?: string
          dedupe_key: string
          doctor_id: string
          id?: string
          last_error?: string | null
          payload?: NonNullable<Json>
          processed_at?: string | null
          run_after?: string
          status?: string
          template_name: string
        }
        Update: {
          appointment_id?: string | null
          attempts?: number
          created_at?: string
          dedupe_key?: string
          doctor_id?: string
          id?: string
          last_error?: string | null
          payload?: NonNullable<Json>
          processed_at?: string | null
          run_after?: string
          status?: string
          template_name?: string
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_outbox_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_outbox_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      working_hours: {
        Row: {
          day_of_week: number
          doctor_id: string
          end_time: string | null
          end_time_2: string | null
          id: string
          is_open: boolean
          practitioner_id: string
          start_time: string | null
          start_time_2: string | null
        }
        ComputedFields: never
        Insert: {
          day_of_week: number
          doctor_id: string
          end_time?: string | null
          end_time_2?: string | null
          id?: string
          is_open?: boolean
          practitioner_id?: string
          start_time?: string | null
          start_time_2?: string | null
        }
        Update: {
          day_of_week?: number
          doctor_id?: string
          end_time?: string | null
          end_time_2?: string | null
          id?: string
          is_open?: boolean
          practitioner_id?: string
          start_time?: string | null
          start_time_2?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "working_hours_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "working_hours_practitioner_fk"
            columns: ["practitioner_id", "doctor_id"]
            isOneToOne: false
            referencedRelation: "practitioners"
            referencedColumns: ["id", "doctor_id"]
          },
        ]
      }
    }
    Views: {
      directory_entries_v: {
        Row: {
          avg_rating: number | null
          city: string | null
          clinic_name: string | null
          consultation_fee: number | null
          experience_years: number | null
          full_name: string | null
          id: string | null
          locality: string | null
          pincode: string | null
          practitioner_slug: string | null
          profile_photo_url: string | null
          qualifications: string | null
          review_count: number | null
          slug: string | null
          specialization: string | null
          state: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      patients_with_doctors: {
        Row: {
          age: number | null
          auto_created: boolean | null
          created_at: string | null
          doctor_id: string | null
          email: string | null
          first_visit: string | null
          gender: string | null
          id: string | null
          last_practitioner_id: string | null
          last_visit: string | null
          name: string | null
          notes: string | null
          patient_since: string | null
          phone: string | null
          practitioner_ids: string[] | null
          total_visits: number | null
          updated_at: string | null
          weight: number | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "patients_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      pharmacy_batches_v: {
        Row: {
          batch_number: string | null
          created_at: string | null
          days_to_expiry: number | null
          doctor_id: string | null
          expiry_date: string | null
          expiry_status: string | null
          form: string | null
          id: string | null
          item_id: string | null
          item_is_active: boolean | null
          item_name: string | null
          mrp: number | null
          shelf_location: string | null
          stock_qty: number | null
          strength: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "pharmacy_batches_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_batches_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_catalog_v"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_batches_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_batches_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_stock_v"
            referencedColumns: ["item_id"]
          },
        ]
      }
      pharmacy_catalog_v: {
        Row: {
          barcode: string | null
          brand_name: string | null
          created_at: string | null
          doctor_id: string | null
          form: string | null
          generic_name: string | null
          gst_effective_from: string | null
          gst_rate: number | null
          hsn_code: string | null
          id: string | null
          is_active: boolean | null
          is_low_stock: boolean | null
          manufacturer: string | null
          max_stock_level: number | null
          name: string | null
          pack_size: number | null
          reorder_level: number | null
          reorder_qty: number | null
          schedule_class: string | null
          shelf_location: string | null
          stock_qty: number | null
          strength: string | null
          unit_of_measure: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "pharmacy_items_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      pharmacy_h1_register: {
        Row: {
          direction: string | null
          doctor_id: string | null
          event_at: string | null
          item_id: string | null
          item_name: string | null
          patient_id: string | null
          prescriber_address_snapshot: string | null
          prescriber_name_snapshot: string | null
          qty: number | null
          sale_id: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      pharmacy_ndps_ledger: {
        Row: {
          doctor_id: string | null
          event_at: string | null
          event_date: string | null
          item_id: string | null
          item_name: string | null
          movement_id: string | null
          movement_type: string | null
          qty_delta: number | null
          reason: string | null
          reference_id: string | null
          reference_table: string | null
          running_stock: number | null
          strength: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "pharmacy_stock_movements_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_stock_movements_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_catalog_v"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_stock_movements_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_stock_movements_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_stock_v"
            referencedColumns: ["item_id"]
          },
        ]
      }
      pharmacy_ndps_register: {
        Row: {
          doctor_id: string | null
          event_at: string | null
          item_id: string | null
          item_name: string | null
          movement_id: string | null
          movement_type: string | null
          qty_delta: number | null
          running_balance: number | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "pharmacy_stock_movements_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_stock_movements_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_catalog_v"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_stock_movements_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_stock_movements_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_stock_v"
            referencedColumns: ["item_id"]
          },
        ]
      }
      pharmacy_schedule_k_register: {
        Row: {
          batch_id: string | null
          batch_number: string | null
          doctor_id: string | null
          event_at: string | null
          form: string | null
          item_id: string | null
          item_name: string | null
          label_number: number | null
          patient_address: string | null
          patient_age: number | null
          patient_gender: string | null
          patient_id: string | null
          patient_name: string | null
          prescriber_address_snapshot: string | null
          prescriber_name_snapshot: string | null
          prescription_id: string | null
          qty: number | null
          sale_date: string | null
          sale_id: string | null
          sale_line_id: string | null
          strength: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "pharmacy_sale_lines_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_sale_lines_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_batches_v"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_sale_lines_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_sellable_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_sale_lines_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_catalog_v"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_sale_lines_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_sale_lines_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_stock_v"
            referencedColumns: ["item_id"]
          },
          {
            foreignKeyName: "pharmacy_sales_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_sales_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_sales_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients_with_doctors"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_sales_prescription_id_fkey"
            columns: ["prescription_id"]
            isOneToOne: false
            referencedRelation: "prescriptions"
            referencedColumns: ["id"]
          },
        ]
      }
      pharmacy_schedule_x_register: {
        Row: {
          batch_id: string | null
          batch_number: string | null
          direction: string | null
          doctor_id: string | null
          event_at: string | null
          item_id: string | null
          item_name: string | null
          patient_id: string | null
          patient_name: string | null
          prescriber_address_snapshot: string | null
          prescriber_name_snapshot: string | null
          prescription_date: string | null
          prescription_id: string | null
          qty: number | null
          sale_date: string | null
          sale_id: string | null
          sale_line_id: string | null
          strength: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      pharmacy_sellable_batches: {
        Row: {
          batch_number: string | null
          cost_price: number | null
          created_at: string | null
          doctor_id: string | null
          expiry_date: string | null
          grn_line_id: string | null
          id: string | null
          item_id: string | null
          manufacturing_date: string | null
          mrp: number | null
          shelf_location: string | null
          stock_qty: number | null
        }
        ComputedFields: never
        Insert: {
          batch_number?: string | null
          cost_price?: number | null
          created_at?: string | null
          doctor_id?: string | null
          expiry_date?: string | null
          grn_line_id?: string | null
          id?: string | null
          item_id?: string | null
          manufacturing_date?: string | null
          mrp?: number | null
          shelf_location?: string | null
          stock_qty?: number | null
        }
        Update: {
          batch_number?: string | null
          cost_price?: number | null
          created_at?: string | null
          doctor_id?: string | null
          expiry_date?: string | null
          grn_line_id?: string | null
          id?: string | null
          item_id?: string | null
          manufacturing_date?: string | null
          mrp?: number | null
          shelf_location?: string | null
          stock_qty?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "pharmacy_batches_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_batches_grn_line_id_fkey"
            columns: ["grn_line_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_grn_lines"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_batches_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_catalog_v"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_batches_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pharmacy_batches_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "pharmacy_stock_v"
            referencedColumns: ["item_id"]
          },
        ]
      }
      pharmacy_stock_v: {
        Row: {
          barcode: string | null
          batch_count: number | null
          doctor_id: string | null
          expired_qty: number | null
          expired_value_cost: number | null
          expiring_30_qty: number | null
          expiring_90_qty: number | null
          form: string | null
          has_batches: boolean | null
          is_active: boolean | null
          is_low_stock: boolean | null
          is_out_of_stock: boolean | null
          item_id: string | null
          max_stock_level: number | null
          name: string | null
          nearest_expiry: string | null
          reorder_level: number | null
          reorder_qty: number | null
          sellable_qty: number | null
          strength: string | null
          suggested_order_qty: number | null
          value_cost: number | null
          value_mrp: number | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "pharmacy_items_doctor_id_fkey"
            columns: ["doctor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      _apply_plan_upgrade_payment_core: {
        Args: {
          _payment_id: string
          _razorpay_payment_id: string
          _signature?: string
        }
        Returns: Json
      }
      _campaign_check: {
        Args: {
          _cid: string
          _doctor: string
          _is_new: boolean
          _period: string
          _tier: string
        }
        Returns: string
      }
      _code_rate_limited: {
        Args: { _kind: string; _user: string }
        Returns: boolean
      }
      _mr_attribution_for_signup: { Args: { _code: string }; Returns: string }
      _mr_doctor_status: {
        Args: {
          _had_payment: boolean
          _onboarded: boolean
          _plan_end: string
          _plan_status: string
          _tier: string
        }
        Returns: string
      }
      _mr_invite_caller: { Args: Record<PropertyKey, never>; Returns: string }
      _mr_invite_clean: {
        Args: {
          _city: string
          _clinic_name: string
          _contact_consent: boolean
          _doctor_name: string
          _notes: string
          _phone: string
          _specialty: string
          _state: string
          _suggested_plan: string
        }
        Returns: Json
      }
      _mr_invite_phone_blocked: {
        Args: { _mr_id: string; _phone: string }
        Returns: boolean
      }
      _ps_bool: { Args: { _default: boolean; _key: string }; Returns: boolean }
      _ps_num: { Args: { _default: number; _key: string }; Returns: number }
      _qualify_referral: {
        Args: { _payment: string; _referred: string }
        Returns: undefined
      }
      _sa_require: { Args: { _perm: string }; Returns: undefined }
      _strip_order_discount: { Args: { _ids: string[] }; Returns: undefined }
      activate_scheduled_plans: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      activate_social_marketing: {
        Args: { _doctor_id: string }
        Returns: undefined
      }
      adjust_stock: {
        Args: { _batch_id: string; _qty_delta: number; _reason: string }
        Returns: undefined
      }
      admin_delete_auth_user: { Args: { _user_id: string }; Returns: undefined }
      admin_delete_mr_data: {
        Args: { _caller: string; _mr_id: string; _reason: string }
        Returns: Json
      }
      admin_get_mr_doctors: {
        Args: { _mr_id: string }
        Returns: {
          city: string
          clinic_name: string
          doctor_id: string
          full_name: string
          onboarded: boolean
          plan_status: string
          plan_tier: string
          signed_up_at: string
        }[]
      }
      admin_mr_summary: {
        Args: Record<PropertyKey, never>
        Returns: {
          doctors_linked: number
          earned: number
          mr_id: string
          paid_doctors: number
          paid_out: number
          pending: number
        }[]
      }
      admin_perf_clinic: { Args: Record<PropertyKey, never>; Returns: string }
      admin_prepare_mr_delete: { Args: { _mr_id: string }; Returns: Json }
      admin_regenerate_mr_code:
        | { Args: { _mr_id: string }; Returns: string }
        | { Args: { _mr_id: string; _reason: string }; Returns: string }
      admin_set_doctor_mr:
        | { Args: { _doctor_id: string; _mr_id: string }; Returns: undefined }
        | {
            Args: { _doctor_id: string; _mr_id: string; _reason: string }
            Returns: undefined
          }
      admin_verify_password: {
        Args: { _password: string; _user_id: string }
        Returns: boolean
      }
      amend_prescription: {
        Args: { _id: string; _patch: Json; _reason: string }
        Returns: Json
      }
      apply_plan_upgrade_payment: {
        Args: {
          _payment_id: string
          _razorpay_payment_id: string
          _signature?: string
        }
        Returns: Json
      }
      apply_referral_code: { Args: { _code: string }; Returns: Json }
      apply_team_clinic_address: {
        Args: { _clinic: string }
        Returns: undefined
      }
      approve_mr_commissions: { Args: { _ids: string[] }; Returns: number }
      billing_scope: {
        Args: Record<PropertyKey, never>
        Returns: {
          clinic_id: string
          is_doctor_login: boolean
          lock_practitioner_id: string
        }[]
      }
      billing_tx: {
        Args: { _practitioner_id?: string; _unattributed?: boolean }
        Returns: {
          amount: number
          appointment_id: string
          commission_amount: number
          commission_percent: number
          is_mock: boolean
          net_amount: number
          patient_name: string
          payment_mode: string
          payment_reference: string
          payment_status: string
          practitioner_id: string
          row_id: string
          service_name: string
          settlement_label: string
          settlement_status: string
          sort_ts: string
          src: number
          status: string
          tx_date: string
          tx_key: string
        }[]
      }
      blog_facets: {
        Args: Record<PropertyKey, never>
        Returns: {
          label: string
          post_count: number
          slug: string
        }[]
      }
      bump_rx_favorite_use: { Args: { _id: string }; Returns: Json }
      bump_rx_set_use: { Args: { _id: string }; Returns: Json }
      caller_is_doctor_login: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      can_share_prescription: { Args: { _doctor_id: string }; Returns: boolean }
      cancel_appointment_by_token: {
        Args: { _doctor_id: string; _phone: string; _token: string }
        Returns: Json
      }
      cancel_custom_plan: { Args: { _doctor_id: string }; Returns: undefined }
      check_phone_registration: {
        Args: { _intended_account_type: string; _phone: string }
        Returns: boolean
      }
      check_prescription_safety: {
        Args: {
          _consult_mode?: string
          _doctor_id: string
          _medicines: Json
          _patient_id: string
        }
        Returns: Json
      }
      claim_referral: { Args: { _code: string }; Returns: Json }
      claim_whatsapp_outbox: {
        Args: { batch_limit?: number }
        Returns: {
          appointment_id: string | null
          attempts: number
          created_at: string
          dedupe_key: string
          doctor_id: string
          id: string
          last_error: string | null
          payload: NonNullable<Json>
          processed_at: string | null
          run_after: string
          status: string
          template_name: string
        }[]
        SetofOptions: {
          from: "*"
          to: "whatsapp_outbox"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      clinic_doctor_seat_limit: {
        Args: { _doctor_id: string }
        Returns: number
      }
      clinic_erx_enabled: { Args: { _doctor_id: string }; Returns: boolean }
      clinic_kb_suggestions_enabled: {
        Args: { _doctor: string }
        Returns: boolean
      }
      clinic_multi_doctor_enabled: {
        Args: { _doctor_id: string }
        Returns: boolean
      }
      clinic_slug_problem: {
        Args: { _clinic: string; _slug: string }
        Returns: string
      }
      clinic_slug_suggestion: {
        Args: { _city: string; _clinic: string; _name: string }
        Returns: string
      }
      clinical_row_visible: {
        Args: {
          _doctor_id: string
          _patient_id: string
          _practitioner_id: string
        }
        Returns: boolean
      }
      close_ndps_day: {
        Args: { _date: string; _doctor_id: string }
        Returns: number
      }
      close_po_short: {
        Args: { _po_id: string; _reason: string }
        Returns: undefined
      }
      complete_mr_onboarding:
        | {
            Args: {
              _city: string
              _company?: string
              _full_name: string
              _state: string
            }
            Returns: undefined
          }
        | {
            Args: {
              _city: string
              _company?: string
              _email: string
              _full_name: string
              _state: string
            }
            Returns: undefined
          }
      compute_prorata_mrp: {
        Args: { _pack_mrp: number; _pack_size: number; _qty: number }
        Returns: number
      }
      consume_rate_limit: {
        Args: { _key: string; _limit: number; _window_seconds: number }
        Returns: boolean
      }
      consume_stock: {
        Args: {
          _batch_id: string
          _movement_type: string
          _qty: number
          _reference_id: string
          _reference_table: string
        }
        Returns: undefined
      }
      create_mr_invite: {
        Args: {
          _city: string
          _clinic_name: string
          _contact_consent: boolean
          _doctor_name: string
          _notes: string
          _phone: string
          _specialty: string
          _state: string
          _suggested_plan: string
        }
        Returns: Json
      }
      create_otc_sale: {
        Args: {
          _lines: Json
          _patient_id: string
          _payment_method: string
          _payment_reference: string
        }
        Returns: string
      }
      create_prescription_share: {
        Args: { _prescription_id: string }
        Returns: Json
      }
      create_purchase_order: {
        Args: { _expected_date?: string; _lines: Json; _supplier_id: string }
        Returns: string
      }
      delete_mr_invite: { Args: { _id: string }; Returns: undefined }
      dev_attribute_mr_signup: {
        Args: { _mr_code: string; _user_id: string }
        Returns: boolean
      }
      directory_facets: {
        Args: { p_city?: string }
        Returns: {
          doctor_count: number
          kind: string
          label: string
          slug: string
        }[]
      }
      directory_slugify: { Args: { t: string }; Returns: string }
      dispense_prescription: {
        Args: {
          _confirm_repeat?: boolean
          _lines: Json
          _payment_method?: string
          _payment_reference?: string
          _prescription_id: string
        }
        Returns: string
      }
      doctor_active_custom_plan: {
        Args: { _doctor_id: string }
        Returns: {
          base_tier: string
          cancelled_by: string | null
          doctor_id: string
          extra_features: string[]
          monthly_appointments_limit: number | null
          monthly_price: number
          removed_features: string[]
          request_id: string | null
          status: string
          updated_at: string
          valid_from: string
          valid_until: string | null
        }
        SetofOptions: {
          from: "*"
          to: "doctor_custom_plans"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      doctor_has_feature: {
        Args: { _doctor_id: string; _feature_key: string }
        Returns: boolean
      }
      doctor_has_live_plan: { Args: { _doctor_id: string }; Returns: boolean }
      doctor_has_premium_access: {
        Args: { _doctor_id: string }
        Returns: boolean
      }
      doctor_monthly_appointment_limit: {
        Args: { _doctor_id: string }
        Returns: number
      }
      doctor_tier_default: {
        Args: { _doctor_id: string; _feature_key: string }
        Returns: boolean
      }
      drug_base_word: { Args: { _generic: string }; Returns: string }
      drug_import_row_error: { Args: { _r: Json }; Returns: string }
      drug_source_import_allowed: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      drug_source_row_error: { Args: { _r: Json }; Returns: string }
      drug_strength_mg_total: { Args: { _strength: string }; Returns: string }
      effective_mr_rates: {
        Args: { _mr_id: string }
        Returns: {
          max_cycles: number
          tier1_cycles: number
          tier1_percent: number
          tier2_percent: number
        }[]
      }
      end_social_marketing: { Args: { _doctor_id: string }; Returns: undefined }
      enqueue_batch_recall_notifications: {
        Args: { _batch_id: string; _message_note?: string }
        Returns: number
      }
      enqueue_pharmacy_payment_due_reminders: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      enqueue_whatsapp_time_reminders: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      ensure_invoice_for_appointment: {
        Args: { _appointment_id: string }
        Returns: undefined
      }
      ensure_invoice_for_pharmacy_sale: {
        Args: { _sale_id: string }
        Returns: undefined
      }
      ensure_primary_practitioner: {
        Args: { _doctor_id: string }
        Returns: string
      }
      erx_allergy_key: { Args: { _key: string }; Returns: string }
      erx_amount_text: {
        Args: { _amount: number; _unit: string }
        Returns: string
      }
      erx_assert_can_manage_rules: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      erx_booked_followups: {
        Args: { _prescription_ids: string[] }
        Returns: string[]
      }
      erx_can_change_rx: {
        Args: { _doctor_id: string; _practitioner_id: string }
        Returns: boolean
      }
      erx_can_read_drugs: { Args: { _doctor_id: string }; Returns: boolean }
      erx_diagnosis_match: {
        Args: { _stored: string; _typed: string }
        Returns: number
      }
      erx_drug_flags: {
        Args: { _ids: string[] }
        Returns: {
          antibacterial: boolean
          controlled: boolean
          drug_id: string
        }[]
      }
      erx_history_lines: {
        Args: { _practitioner_id: string }
        Returns: {
          line: Json
          med_key: string
          pos: number
          used_on: string
        }[]
      }
      erx_ingredient_key: { Args: { _text: string }; Returns: string }
      erx_insights_scope: {
        Args: Record<PropertyKey, never>
        Returns: {
          clinic_id: string
          is_doctor_login: boolean
          own_practitioner_id: string
        }[]
      }
      erx_keys_match: { Args: { _a: string; _b: string }; Returns: boolean }
      erx_keys_share_ingredient: {
        Args: { _a: string; _b: string }
        Returns: boolean
      }
      erx_line_daily_mg: { Args: { _line: Json }; Returns: number }
      erx_line_num: { Args: { _v: Json }; Returns: number }
      erx_line_schedule: {
        Args: { _m: Json }
        Returns: Record<string, unknown>
      }
      erx_med_key: { Args: { _m: Json }; Returns: string }
      erx_rule_list_valid: {
        Args: { _allowed?: string[]; _v: Json }
        Returns: boolean
      }
      erx_rule_params_valid: {
        Args: { _kind: string; _params: Json }
        Returns: boolean
      }
      erx_rule_text_valid: { Args: { _v: Json }; Returns: boolean }
      erx_words_within: {
        Args: { _part: string; _whole: string }
        Returns: boolean
      }
      expire_abandoned_plan_orders: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      expire_custom_plans: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      expire_overdue_appointments: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      expire_paid_plans: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      expire_trials: { Args: Record<PropertyKey, never>; Returns: number }
      find_my_appointments: {
        Args: { _doctor_id: string; _phone: string; _token: string }
        Returns: Json
      }
      finish_drug_source_release: {
        Args: { _release: string; _sha: string; _source: string }
        Returns: Json
      }
      finish_kb_release: {
        Args: { _release: string; _sha: string; _source: string }
        Returns: Json
      }
      flag_payment_needs_refund: {
        Args: { _message: string; _payment_id: string; _reason: string }
        Returns: undefined
      }
      generate_mr_code: { Args: Record<PropertyKey, never>; Returns: string }
      get_active_sale: { Args: Record<PropertyKey, never>; Returns: Json }
      get_appointment_by_token: {
        Args: { _doctor_id: string; _phone: string; _token: string }
        Returns: {
          amount: number
          appointment_type: string
          chief_complaint: string
          created_at: string
          date: string
          doctor_id: string
          gateway_order_id: string
          gateway_payment_id: string
          id: string
          meeting_link: string
          paid_at: string
          patient_name: string
          patient_phone: string
          payment_gateway: string
          payment_method: string
          payment_status: string
          practitioner_id: string
          practitioner_name: string
          reschedule_count: number
          service_name: string
          status: string
          time_slot: string
          token_number: string
        }[]
      }
      get_appointment_cap_usage: {
        Args: { _doctor_id: string }
        Returns: {
          appointments_cap: number
          appointments_unlimited: boolean
          appointments_used: number
          is_premium: boolean
          standard_cap: number
        }[]
      }
      get_appointment_dates: {
        Args: { _from: string; _practitioner_id?: string; _to: string }
        Returns: string[]
      }
      get_appointment_status_counts: {
        Args: { _date?: string; _practitioner_id?: string }
        Returns: Json
      }
      get_batch_recall_context: { Args: { _batch_id: string }; Returns: Json }
      get_batch_recall_trace: {
        Args: { _batch_id: string }
        Returns: {
          patient_id: string
          patient_name: string
          patient_phone: string
          patient_record_missing: boolean
          qty: number
          sale_date: string
          sale_id: string
        }[]
      }
      get_billing_invoices: {
        Args: {
          _limit?: number
          _offset?: number
          _practitioner_id?: string
          _unattributed?: boolean
        }
        Returns: Json
      }
      get_billing_summary: {
        Args: {
          _card_from?: string
          _card_to?: string
          _day?: string
          _from: string
          _practitioner_id?: string
          _to: string
          _unattributed?: boolean
          _week_from?: string
          _week_to?: string
        }
        Returns: Json
      }
      get_billing_transactions: {
        Args: {
          _from: string
          _limit?: number
          _mode?: string
          _offset?: number
          _practitioner_id?: string
          _search?: string
          _status?: string
          _to: string
          _unattributed?: boolean
        }
        Returns: Json
      }
      get_clinic_doctor_access: { Args: { _doctor_id: string }; Returns: Json }
      get_dashboard_stats: {
        Args: { _include_revenue?: boolean; _practitioner_id?: string }
        Returns: Json
      }
      get_discount_quote: {
        Args: { _code?: string; _list: number; _period: string; _tier: string }
        Returns: Json
      }
      get_doctor_feature_access: {
        Args: { _doctor_id: string }
        Returns: {
          custom_plan_effect: string
          default_min_tier: string
          description: string
          effective_enabled: boolean
          feature_key: string
          included_by_plan: boolean
          is_requestable: boolean
          label: string
          override_active: boolean
          override_enabled: boolean
          override_expires_at: string
          override_granted_at: string
          override_granted_by: string
          override_reason: string
          source: string
        }[]
      }
      get_doctor_import_access: { Args: { _doctor_id: string }; Returns: Json }
      get_doctor_plan_details: {
        Args: { _doctor_id: string }
        Returns: {
          plan_end: string
          plan_status: string
          trial_end: string
        }[]
      }
      get_doctor_plan_status: { Args: { _doctor_id: string }; Returns: string }
      get_drug_master_by_ids: {
        Args: { _doctor_id: string; _ids: string[] }
        Returns: {
          brand_name: string
          composition: string
          form: string
          generic_name: string
          id: string
          is_nlem: boolean
          schedule_class: string
          strength: string
          therapeutic_class: string
          verified: boolean
        }[]
      }
      get_fefo_batches: {
        Args: { _item_id: string; _qty_needed: number }
        Returns: {
          available_qty: number
          batch_id: string
          batch_number: string
          expiry_date: string
          mrp: number
        }[]
      }
      get_followups_due: {
        Args: {
          _from: string
          _limit?: number
          _practitioner_id?: string
          _to: string
        }
        Returns: {
          already_booked: boolean
          follow_up_date: string
          follow_up_instructions: string
          patient_id: string
          patient_name: string
          phone: string
          practitioner_id: string
          prescription_id: string
          rx_date: string
        }[]
      }
      get_inspection_pack: {
        Args: { _doctor_id: string; _from: string; _to: string }
        Returns: Json
      }
      get_inventory_summary: {
        Args: { _doctor_id: string }
        Returns: {
          expired_batches: number
          expired_qty: number
          expired_value_cost: number
          expiring_30_batches: number
          expiring_30_qty: number
          expiring_90_batches: number
          low_stock_items: number
          out_of_stock_items: number
          stocked_items: number
          value_cost: number
          value_mrp: number
        }[]
      }
      get_mr_referral_discount: {
        Args: Record<PropertyKey, never>
        Returns: {
          payments: number
          percent: number
        }[]
      }
      get_my_commission_rates: {
        Args: Record<PropertyKey, never>
        Returns: {
          max_cycles: number
          tier1_cycles: number
          tier1_percent: number
          tier2_percent: number
        }[]
      }
      get_my_commission_summary: { Args: { _month?: string }; Returns: Json }
      get_my_mr_doctor_detail: { Args: { _doctor_id: string }; Returns: Json }
      get_my_mr_doctor_list: {
        Args: Record<PropertyKey, never>
        Returns: {
          city: string
          clinic_name: string
          cycles_done: number
          doctor_id: string
          earned: number
          full_name: string
          is_test: boolean
          max_cycles: number
          onboarding_status: string
          phone: string
          plan_billing_period: string
          plan_end: string
          plan_status: string
          plan_tier: string
          signed_up_at: string
          specialization: string
          status: string
          trial_active: boolean
          trial_days_left: number
          trial_end: string
        }[]
      }
      get_my_mr_doctors: {
        Args: Record<PropertyKey, never>
        Returns: {
          city: string
          clinic_name: string
          full_name: string
          onboarding_status: string
          phone: string
          plan_status: string
          signed_up_at: string
          specialization: string
        }[]
      }
      get_my_mr_invites: {
        Args: Record<PropertyKey, never>
        Returns: {
          city: string
          clinic_name: string
          created_at: string
          doctor_name: string
          effective_status: string
          expires_at: string
          id: string
          invited_at: string
          notes: string
          phone: string
          specialty: string
          state: string
          status: string
          suggested_plan: string
        }[]
      }
      get_my_mr_link: { Args: Record<PropertyKey, never>; Returns: string }
      get_my_mr_referral: {
        Args: Record<PropertyKey, never>
        Returns: {
          code: string
          link: string
        }[]
      }
      get_my_practitioner_revenue: {
        Args: { _from: string; _to: string }
        Returns: Json
      }
      get_my_queue_status: {
        Args: { _doctor_id: string; _phone: string; _token: string }
        Returns: Json
      }
      get_my_referral_code: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      get_my_referrals: { Args: Record<PropertyKey, never>; Returns: Json }
      get_ndps_day_close_status: {
        Args: { _doctor_id: string; _from: string; _to: string }
        Returns: {
          close_date: string
          closed_at: string
          closed_by: string
          closing_stock: number
          item_id: string
          item_name: string
          late_entry_count: number
          movement_count: number
          opening_stock: number
          status: string
        }[]
      }
      get_ndps_form_register: {
        Args: { _doctor_id: string; _form: string; _from: string; _to: string }
        Returns: {
          authorised_limit: number
          closed_at: string
          closed_by: string
          closing_stock: number
          day_closed: boolean
          dispensed_to: Json
          document_ref: string
          drug_qty: number
          entry_date: string
          form: string
          illness: string
          item_id: string
          item_name: string
          opening_stock: number
          patient_address: string
          patient_id: string
          patient_name: string
          patient_phone: string
          qty_dispensed: number
          qty_other_adjustments: number
          qty_received: number
          qty_returned: number
          received_from: string
          remarks: string
          sale_id: string
          strength: string
        }[]
      }
      get_or_create_dev_user:
        | {
            Args: { _full_name?: string; _phone: string }
            Returns: {
              email: string
              password: string
              user_id: string
            }[]
          }
        | {
            Args: { _full_name?: string; _is_signup?: boolean; _phone: string }
            Returns: {
              email: string
              password: string
              user_id: string
            }[]
          }
      get_patient_created_dates: {
        Args: { _from: string; _practitioner_id?: string; _to: string }
        Returns: string[]
      }
      get_patient_import_access: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      get_pharmacy_expiry_loss: {
        Args: { _doctor_id: string; _from: string; _to: string }
        Returns: {
          batches: number
          cost_lost: number
          item_id: string
          name: string
          quantity: number
          strength: string
        }[]
      }
      get_pharmacy_expiry_loss_totals: {
        Args: { _doctor_id: string; _from: string; _to: string }
        Returns: {
          batches: number
          cost_lost: number
          items: number
          quantity: number
        }[]
      }
      get_pharmacy_grns_page: {
        Args: {
          _doctor_id: string
          _from?: string
          _limit?: number
          _offset?: number
          _search?: string
          _to?: string
        }
        Returns: Json
      }
      get_pharmacy_gst_summary: {
        Args: { _doctor_id: string; _from: string; _to: string }
        Returns: {
          cgst_amount: number
          gst_amount: number
          lines: number
          rate_percent: number
          returns_gst_amount: number
          returns_taxable_value: number
          sgst_amount: number
          taxable_value: number
        }[]
      }
      get_pharmacy_hsn_summary: {
        Args: { _doctor_id: string; _from: string; _to: string }
        Returns: {
          gst_amount: number
          hsn_code: string
          quantity: number
          rate_percent: number
          taxable_value: number
        }[]
      }
      get_pharmacy_import_access: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      get_pharmacy_item_gst_rate: {
        Args: { _as_of?: string; _item_id: string }
        Returns: number
      }
      get_pharmacy_item_master: {
        Args: { _doctor_id: string; _item_ids: string[] }
        Returns: {
          generic_name: string
          item_id: string
          master_drug_id: string
        }[]
      }
      get_pharmacy_license_alerts: {
        Args: { _doctor_id: string }
        Returns: {
          days_remaining: number
          expiry: string
          kind: string
        }[]
      }
      get_pharmacy_margin_report: {
        Args: { _doctor_id: string; _from: string; _to: string }
        Returns: {
          cost: number
          item_id: string
          margin: number
          margin_percent: number
          name: string
          quantity: number
          revenue_ex_gst: number
        }[]
      }
      get_pharmacy_margin_totals: {
        Args: { _doctor_id: string; _from: string; _to: string }
        Returns: {
          cost: number
          margin: number
          margin_percent: number
          quantity: number
          revenue_ex_gst: number
        }[]
      }
      get_pharmacy_outstanding: { Args: { _doctor_id: string }; Returns: Json }
      get_pharmacy_po_detail: { Args: { _po_id: string }; Returns: Json }
      get_pharmacy_pos_page: {
        Args: {
          _doctor_id: string
          _from?: string
          _limit?: number
          _offset?: number
          _search?: string
          _status?: string
          _supplier_id?: string
          _to?: string
        }
        Returns: Json
      }
      get_pharmacy_purchase_summary: {
        Args: { _doctor_id: string; _from: string; _to: string }
        Returns: {
          grns: number
          items_received: number
          quantity_received: number
          supplier_id: string
          supplier_name: string
          value_at_cost: number
        }[]
      }
      get_pharmacy_recalls_page: {
        Args: { _doctor_id: string; _limit?: number; _offset?: number }
        Returns: Json
      }
      get_pharmacy_report_overview: {
        Args: { _doctor_id: string }
        Returns: {
          last7_bills: number
          last7_sales: number
          month_bills: number
          month_sales: number
          today_bills: number
          today_sales: number
        }[]
      }
      get_pharmacy_sale_detail: { Args: { _sale_id: string }; Returns: Json }
      get_pharmacy_sale_preview: {
        Args: { _doctor_id: string; _lines: Json }
        Returns: Json
      }
      get_pharmacy_sales_by_payment: {
        Args: { _doctor_id: string; _from: string; _to: string }
        Returns: {
          bills: number
          gross_sales: number
          net_sales: number
          payment_method: string
          returns_amount: number
        }[]
      }
      get_pharmacy_sales_page: {
        Args: {
          _doctor_id: string
          _from?: string
          _limit?: number
          _offset?: number
          _search?: string
          _status?: string
          _to?: string
        }
        Returns: Json
      }
      get_pharmacy_sales_report: {
        Args: {
          _doctor_id: string
          _from: string
          _group?: string
          _to: string
        }
        Returns: {
          bills: number
          gross_sales: number
          gst_collected: number
          items_sold: number
          net_sales: number
          period: string
          returns_amount: number
        }[]
      }
      get_pharmacy_stock_for_drugs: {
        Args: { _doctor_id: string; _drug_ids: string[] }
        Returns: {
          drug_id: string
          item_id: string
          name: string
          sellable_qty: number
        }[]
      }
      get_pharmacy_stock_for_names: {
        Args: { _doctor_id: string; _names: string[] }
        Returns: {
          input_name: string
          item_id: string
          match_kind: string
          name: string
          sellable_qty: number
        }[]
      }
      get_pharmacy_substitutes: {
        Args: { _doctor_id: string; _item_id: string; _limit?: number }
        Returns: {
          expiring_90_qty: number
          form: string
          generic_name: string
          item_id: string
          match_level: string
          mrp: number
          name: string
          nearest_expiry: string
          schedule_class: string
          sellable_qty: number
          strength: string
        }[]
      }
      get_pharmacy_supplier_detail: {
        Args: { _supplier_id: string }
        Returns: Json
      }
      get_pharmacy_suppliers_overview: {
        Args: { _doctor_id: string; _search?: string; _status?: string }
        Returns: Json
      }
      get_pharmacy_top_items: {
        Args: {
          _by?: string
          _doctor_id: string
          _from: string
          _limit?: number
          _to: string
        }
        Returns: {
          item_id: string
          name: string
          quantity: number
          revenue: number
          strength: string
        }[]
      }
      get_practitioner_revenue: {
        Args: { _from: string; _to: string }
        Returns: Json
      }
      get_prescribing_analytics: {
        Args: { _from: string; _practitioner_id?: string; _to: string }
        Returns: Json
      }
      get_prescription_dispense_status: {
        Args: { _prescription_id: string }
        Returns: Json
      }
      get_prescriptions_dispense_summary: {
        Args: { _ids: string[] }
        Returns: Json
      }
      get_public_doctor_page: { Args: { _slug: string }; Returns: Json }
      get_public_feature_flags: {
        Args: { _doctor_id: string }
        Returns: {
          effective_enabled: boolean
          feature_key: string
        }[]
      }
      get_public_next_available: {
        Args: { _days?: number; _doctor_id: string }
        Returns: {
          next_date: string
          next_time: string
          practitioner_id: string
        }[]
      }
      get_public_practitioners: {
        Args: { _doctor_id: string }
        Returns: {
          avg_rating: number
          bio: string
          bookable: boolean
          consultation_fee: number
          directory_listed: boolean
          display_name: string
          experience_years: number
          id: string
          is_owner: boolean
          is_primary: boolean
          online_booking: boolean
          photo_url: string
          qualifications: string
          registration_number: string
          review_count: number
          slot_duration_minutes: number
          slug: string
          sort_order: number
          specialization: string
        }[]
      }
      get_public_queue: {
        Args: { _doctor_id: string; _practitioner_id?: string }
        Returns: Json
      }
      get_public_service_practitioners: {
        Args: { _doctor_id: string }
        Returns: {
          practitioner_id: string
          service_id: string
        }[]
      }
      get_public_verification: { Args: { _doctor_id: string }; Returns: string }
      get_queue_position: { Args: { _appointment_id: string }; Returns: number }
      get_recent_medicines: {
        Args: { _limit?: number; _practitioner_id: string }
        Returns: {
          drug_id: string
          last_used: string
          med_key: string
          name: string
          score: number
          strength: string
          uses: number
        }[]
      }
      get_reorder_alerts: {
        Args: { _doctor_id: string }
        Returns: {
          current_stock: number
          item_id: string
          item_name: string
          reorder_level: number
          reorder_qty: number
        }[]
      }
      get_rx_kb_suggestions: {
        Args: {
          _consult_mode?: string
          _diagnosis: string
          _limit?: number
          _medicines?: Json
          _patient_id: string
          _practitioner_id: string
        }
        Returns: Json
      }
      get_rx_medicine_stats: {
        Args: { _keys: string[]; _practitioner_id: string }
        Returns: {
          last_used: string
          med_key: string
          uses: number
          usual: Json
        }[]
      }
      get_rx_set_suggestions: {
        Args: { _diagnosis: string; _practitioner_id: string }
        Returns: {
          matched_tag: string
          name: string
          set_id: string
          use_count: number
        }[]
      }
      get_rx_suggestions: {
        Args: { _diagnosis: string; _limit?: number; _practitioner_id: string }
        Returns: {
          drug_id: string
          last_used: string
          med_key: string
          name: string
          score: number
          strength: string
          uses: number
        }[]
      }
      get_schedule_k_register: {
        Args: { _doctor_id: string; _from: string; _to: string }
        Returns: {
          batch_id: string | null
          batch_number: string | null
          doctor_id: string | null
          event_at: string | null
          form: string | null
          item_id: string | null
          item_name: string | null
          label_number: number | null
          patient_address: string | null
          patient_age: number | null
          patient_gender: string | null
          patient_id: string | null
          patient_name: string | null
          prescriber_address_snapshot: string | null
          prescriber_name_snapshot: string | null
          prescription_id: string | null
          qty: number | null
          sale_date: string | null
          sale_id: string | null
          sale_line_id: string | null
          strength: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "pharmacy_schedule_k_register"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      get_schedule_x_register: {
        Args: { _doctor_id: string; _from: string; _to: string }
        Returns: {
          batch_id: string | null
          batch_number: string | null
          direction: string | null
          doctor_id: string | null
          event_at: string | null
          item_id: string | null
          item_name: string | null
          patient_id: string | null
          patient_name: string | null
          prescriber_address_snapshot: string | null
          prescriber_name_snapshot: string | null
          prescription_date: string | null
          prescription_id: string | null
          qty: number | null
          sale_date: string | null
          sale_id: string | null
          sale_line_id: string | null
          strength: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "pharmacy_schedule_x_register"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      get_seat_order_quote: { Args: { _qty: number }; Returns: Json }
      get_shared_prescription: {
        Args: { _phone_last4: string; _token: string }
        Returns: Json
      }
      get_slot_counts: {
        Args: {
          _appointment_type?: string
          _date: string
          _doctor_id: string
          _practitioner_id?: string
        }
        Returns: {
          booked: number
          time_slot: string
        }[]
      }
      get_upcoming_checkup: {
        Args: { _doctor_id: string; _phone: string; _token?: string }
        Returns: {
          doctor_name: string
          frequency: Database["public"]["Enums"]["checkup_frequency"]
          next_checkup_date: string
          reminder_enabled: boolean
        }[]
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      import_drug_master: { Args: { _rows: Json }; Returns: Json }
      import_drug_source_batch: {
        Args: { _release: string; _rows: Json; _source: string }
        Returns: Json
      }
      import_erx_rules: { Args: { _rules: Json }; Returns: Json }
      import_kb_batch: {
        Args: { _release: string; _rows: Json; _source: string }
        Returns: Json
      }
      import_patients: {
        Args: { _file_name?: string; _rows: Json }
        Returns: Json
      }
      import_pharmacy_catalog: {
        Args: { _file_name?: string; _rows: Json }
        Returns: Json
      }
      invoice_row_visible: {
        Args: { _doctor_id: string; _practitioner_id: string }
        Returns: boolean
      }
      is_active_team_member: { Args: { _user_id: string }; Returns: boolean }
      is_clinic_slug_available: { Args: { _slug: string }; Returns: Json }
      is_doctor_login: { Args: { _doctor_id: string }; Returns: boolean }
      issue_prescription: { Args: { _id: string }; Returns: Json }
      kb_add_condition: {
        Args: { _label: string; _source: string }
        Returns: string
      }
      kb_add_source_term: {
        Args: { _condition_id: string; _label: string }
        Returns: undefined
      }
      kb_add_term: {
        Args: { _condition_id: string; _lang: string; _term: string }
        Returns: string
      }
      kb_approve_recommendation: {
        Args: {
          _id: string
          _on: string
          _registration: string
          _reviewer: string
          _version: number
        }
        Returns: undefined
      }
      kb_approve_term: {
        Args: { _id: string; _on: string; _reviewer: string }
        Returns: undefined
      }
      kb_assert_can_import: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      kb_assert_can_review: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      kb_caller_clinic: { Args: Record<PropertyKey, never>; Returns: string }
      kb_condition_live: { Args: { _condition_id: string }; Returns: boolean }
      kb_coverage: { Args: Record<PropertyKey, never>; Returns: Json }
      kb_edit_distance: { Args: { _a: string; _b: string }; Returns: number }
      kb_get_drug: {
        Args: { _id: string }
        Returns: {
          form: string
          generic_name: string
          id: string
          schedule_class: string
          schedule_known: boolean
          strength: string
        }[]
      }
      kb_import_row_error: { Args: { _r: Json }; Returns: string }
      kb_is_platform_viewer: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      kb_is_typo: { Args: { _term: string; _typed: string }; Returns: boolean }
      kb_link_clinic_term: {
        Args: { _condition_id: string; _typed: string }
        Returns: undefined
      }
      kb_list_conditions: {
        Args: { _doctor: string; _query: string }
        Returns: {
          id: string
          label: string
        }[]
      }
      kb_log_event: {
        Args: {
          _action: string
          _after: Json
          _before: Json
          _id: string
          _table: string
          _version: number
        }
        Returns: undefined
      }
      kb_match_conditions: {
        Args: { _doctor: string; _typed: string }
        Returns: {
          condition_id: string
          how: string
          matched_term: string
          score: number
        }[]
      }
      kb_match_parts: {
        Args: { _doctor: string; _typed: string }
        Returns: {
          condition_id: string
          how: string
          matched_term: string
          score: number
        }[]
      }
      kb_save_recommendation: {
        Args: { _id: string; _patch: Json }
        Returns: string
      }
      kb_search_generic_drugs: {
        Args: { _query: string }
        Returns: {
          form: string
          generic_name: string
          id: string
          schedule_class: string
          schedule_known: boolean
          source: string
          strength: string
        }[]
      }
      kb_set_recommendation_enabled: {
        Args: { _enabled: boolean; _id: string }
        Returns: undefined
      }
      kb_set_term_enabled: {
        Args: { _enabled: boolean; _id: string }
        Returns: undefined
      }
      kb_term_key: { Args: { _text: string }; Returns: string }
      kb_unlink_clinic_term: { Args: { _term_key: string }; Returns: undefined }
      link_pharmacy_items_to_master: {
        Args: { _dry_run?: boolean }
        Returns: Json
      }
      list_verification_requests: {
        Args: { _doctor_id?: string }
        Returns: {
          certificate_path: string
          city: string
          clinic_name: string
          doctor_id: string
          full_name: string
          medical_council: string
          note: string
          registration_number: string
          reviewed_at: string
          submitted_at: string
          verification_status: string
        }[]
      }
      log_clinical_access: { Args: { _patient_id: string }; Returns: undefined }
      log_erx_event: { Args: { _kind: string; _ref: Json }; Returns: undefined }
      log_pharmacy_compliance_export: {
        Args: { _format: string; _from: string; _to: string }
        Returns: string
      }
      lookup_pharmacy_item_by_barcode: {
        Args: { _code: string; _doctor_id: string }
        Returns: {
          form: string
          is_active: boolean
          item_id: string
          mrp: number
          name: string
          nearest_expiry: string
          pack_size: number
          sellable_qty: number
          strength: string
        }[]
      }
      mark_erx_rule_reviewed: {
        Args: { _id: string; _on: string; _reviewer: string }
        Returns: undefined
      }
      mark_mr_commissions_paid: {
        Args: { _ids: string[]; _reference: string }
        Returns: number
      }
      mark_pharmacy_sale_paid: {
        Args: { _method: string; _reference?: string; _sale_id: string }
        Returns: undefined
      }
      mark_pharmacy_sales_paid: {
        Args: { _method: string; _sale_ids: string[] }
        Returns: number
      }
      mr_invite_expiry_days: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      mr_setting_num: {
        Args: { _fallback: number; _key: string }
        Returns: number
      }
      multi_doctor_setting_valid: {
        Args: { _key: string; _value: Json }
        Returns: boolean
      }
      my_practitioner_id: { Args: { _doctor_id: string }; Returns: string }
      my_slug_clinic_id: { Args: Record<PropertyKey, never>; Returns: string }
      next_pharmacy_number: {
        Args: { _counter_type: string; _doctor_id: string; _prefix: string }
        Returns: string
      }
      own_practitioner_upload_path: {
        Args: { _name: string }
        Returns: boolean
      }
      patient_import_cap: { Args: { _doctor_id: string }; Returns: number }
      patient_import_clinic: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      patient_import_eligible: {
        Args: { _doctor_id: string }
        Returns: boolean
      }
      patient_import_row_error: { Args: { _r: Json }; Returns: string }
      pharmacy_caller_can: {
        Args: { _doctor_id: string; _perm: string }
        Returns: boolean
      }
      pharmacy_caller_clinic: { Args: { _permission: string }; Returns: string }
      pharmacy_import_clinic: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      pharmacy_import_eligible: {
        Args: { _doctor_id: string }
        Returns: boolean
      }
      pharmacy_import_row_error: { Args: { _r: Json }; Returns: string }
      pharmacy_normalize_barcode: { Args: { _code: string }; Returns: string }
      pharmacy_report_check: {
        Args: {
          _doctor_id: string
          _from: string
          _perms: string[]
          _to: string
        }
        Returns: undefined
      }
      pharmacy_report_events: {
        Args: { _doctor_id: string; _from: string; _to: string }
        Returns: {
          amount: number
          batch_id: string
          cost: number
          ev_date: string
          gst: number
          item_id: string
          kind: string
          qty: number
          rate: number
          sale_id: string
        }[]
      }
      pharmacy_rx_can_read: { Args: { _doctor_id: string }; Returns: boolean }
      pharmacy_sale_add_lines: {
        Args: { _doctor_id: string; _lines: Json; _sale_id: string }
        Returns: number[]
      }
      pharmacy_sale_patient_has_phone: {
        Args: { _patient_id: string }
        Returns: boolean
      }
      pharmacy_search_text: {
        Args: {
          _brand: string
          _generic: string
          _name: string
          _strength: string
        }
        Returns: string
      }
      pharmacy_strength_key: { Args: { _t: string }; Returns: string }
      pharmacy_text_key: { Args: { _t: string }; Returns: string }
      pharmacy_today: { Args: Record<PropertyKey, never>; Returns: string }
      phone_owns_clinic: { Args: { _digits: string }; Returns: boolean }
      plan_discount_quote: {
        Args: {
          _code?: string
          _doctor: string
          _list: number
          _period: string
          _tier: string
        }
        Returns: Json
      }
      platform_int_setting: {
        Args: { _default: number; _key: string }
        Returns: number
      }
      practitioner_filled_by_trigger: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      practitioner_manager_clinic: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      practitioner_revenue_core: {
        Args: { _clinic: string; _from: string; _to: string }
        Returns: Json
      }
      practitioner_seat_rank: {
        Args: { _practitioner_id: string }
        Returns: number
      }
      practitioner_within_seats: {
        Args: { _practitioner_id: string }
        Returns: boolean
      }
      prescription_row_visible: {
        Args: { _prescription_id: string }
        Returns: boolean
      }
      prescription_template_config_valid: {
        Args: { _c: Json }
        Returns: boolean
      }
      price_plan_order: {
        Args: { _code?: string; _discountable?: boolean; _payment_id: string }
        Returns: Json
      }
      primary_practitioner_id: { Args: { _doctor_id: string }; Returns: string }
      public_booking_price: {
        Args: {
          _doctor_id: string
          _practitioner_id?: string
          _service_name: string
          _type: string
        }
        Returns: number
      }
      purge_clinical_access_log: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      queue_action: {
        Args: {
          _action: string
          _appointment_id?: string
          _expect?: string
          _payment_method?: string
          _payment_reference?: string
          _practitioner_id?: string
          _reason?: string
        }
        Returns: Json
      }
      queue_action_core: {
        Args: {
          _action: string
          _appointment_id: string
          _expect: string
          _payment_method: string
          _practitioner_id: string
          _reason: string
        }
        Returns: Json
      }
      reassign_practitioner_appointments: {
        Args: { _from: string; _from_date?: string; _to: string }
        Returns: Json
      }
      rebase_custom_plan: { Args: { _doctor_id: string }; Returns: undefined }
      receive_grn: {
        Args: { _lines: Json; _po_id: string; _supplier_id: string }
        Returns: string
      }
      receive_grn_with_invoice: {
        Args: {
          _invoice_date: string
          _invoice_number: string
          _lines: Json
          _po_id: string
          _supplier_id: string
        }
        Returns: string
      }
      record_appointment_vitals: {
        Args: { _appointment_id: string; _vitals: Json }
        Returns: Json
      }
      record_mr_commission: { Args: { _payment_id: string }; Returns: number }
      refresh_drug_popularity: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      reinvite_mr_invite: { Args: { _id: string }; Returns: Json }
      release_due_mr_commissions: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      release_provisional_patient: { Args: { _pid: string }; Returns: boolean }
      renewal_seats_check: {
        Args: { _doctor_id: string; _qty: number }
        Returns: Json
      }
      replace_draft_po: {
        Args: { _expected_date: string; _lines: Json; _po_id: string }
        Returns: undefined
      }
      request_patient_import_limit: {
        Args: { _note?: string; _requested: number }
        Returns: Json
      }
      reschedule_appointment_by_token: {
        Args: {
          _doctor_id: string
          _new_date: string
          _new_time: string
          _phone: string
          _token: string
        }
        Returns: Json
      }
      reserve_verify_code: { Args: { _id: string }; Returns: string }
      resolve_clinic_slug: { Args: { _slug: string }; Returns: string }
      return_sale_line: {
        Args: { _qty: number; _reason: string; _sale_line_id: string }
        Returns: undefined
      }
      revenue_nest_modes: { Args: { _j: Json }; Returns: Json }
      reverse_mr_commission: {
        Args: { _payment_id: string; _reason: string }
        Returns: number
      }
      review_doctor_verification: {
        Args: { _decision: string; _doctor_id: string; _note?: string }
        Returns: Json
      }
      review_patient_import_request: {
        Args: {
          _approved_cap?: number
          _decision: string
          _note?: string
          _request_id: string
        }
        Returns: undefined
      }
      review_plan_request: {
        Args: {
          _appointments_limit?: number
          _approved_features?: string[]
          _decision: string
          _note?: string
          _price?: number
          _request_id: string
          _valid_from?: string
          _valid_until?: string
        }
        Returns: undefined
      }
      revoke_prescription_share: {
        Args: { _prescription_id: string }
        Returns: undefined
      }
      revoke_user_sessions: { Args: { _user_id: string }; Returns: undefined }
      rx_dispense_progress: {
        Args: { _rx: string }
        Returns: {
          dispensed_qty: number
          key: string
          name: string
          prescribed_qty: number
          strength: string
        }[]
      }
      rx_dispense_state: { Args: { _rx: string }; Returns: string }
      rx_med_key: { Args: { _m: Json }; Returns: string }
      rx_medicine_done: {
        Args: { _dispensed: number; _prescribed: number }
        Returns: boolean
      }
      rx_net_lines: {
        Args: { _rx: string }
        Returns: {
          line_id: string
          net: number
          prescribed_name: string
          sale_id: string
        }[]
      }
      rx_norm: { Args: { _t: string }; Returns: string }
      rx_prescribed_qty: { Args: { _m: Json }; Returns: number }
      rx_set_payload_valid: { Args: { _p: Json }; Returns: boolean }
      rx_set_tags_valid: { Args: { _tags: string[] }; Returns: boolean }
      rx_shortcut_can_read: {
        Args: { _doctor_id: string; _practitioner_id: string }
        Returns: boolean
      }
      rx_shortcut_can_write: {
        Args: { _doctor_id: string; _practitioner_id: string }
        Returns: boolean
      }
      sa_has_any_permission: {
        Args: { _permissions: string[]; _user_id: string }
        Returns: boolean
      }
      sa_has_permission: {
        Args: { _permission: string; _user_id: string }
        Returns: boolean
      }
      sa_list_redemptions: { Args: { _campaign?: string }; Returns: Json }
      sa_list_referrals: { Args: Record<PropertyKey, never>; Returns: Json }
      sa_resolve_owed_back: {
        Args: { _note?: string; _reward_id: string }
        Returns: undefined
      }
      sa_void_referral_reward: {
        Args: { _reason?: string; _reward_id: string }
        Returns: undefined
      }
      save_social_marketing_scope: {
        Args: {
          _access_confirmed: boolean
          _ad_spend_monthly: number
          _agreed: boolean
          _agreed_on: string
          _agreement_ref: string
          _approval_process: string
          _calendar_included: boolean
          _community_management: boolean
          _creative_included: boolean
          _doctor_id: string
          _monthly_fee: number
          _notes: string
          _paid_ads: boolean
          _platforms: string[]
          _post_types: string[]
          _posts_per_month: number
          _publishing_by: string
          _reporting_frequency: string
        }
        Returns: string
      }
      search_blog_posts: {
        Args: {
          p_category?: string
          p_limit?: number
          p_offset?: number
          p_query?: string
        }
        Returns: {
          category: string
          doctor_city: string
          doctor_name: string
          doctor_photo_url: string
          doctor_slug: string
          doctor_specialization: string
          excerpt: string
          featured_image_url: string
          id: string
          practitioner_name: string
          practitioner_slug: string
          published_at: string
          reading_minutes: number
          slug: string
          title: string
          total_count: number
          updated_at: string
        }[]
      }
      search_doctors: {
        Args: {
          p_city?: string
          p_limit?: number
          p_offset?: number
          p_query?: string
          p_specialty?: string
        }
        Returns: {
          avg_rating: number
          city: string
          clinic_name: string
          consultation_fee: number
          experience_years: number
          full_name: string
          id: string
          locality: string
          practitioner_slug: string
          profile_photo_url: string
          qualifications: string
          review_count: number
          slug: string
          specialization: string
          state: string
          total_count: number
        }[]
      }
      search_drug_master: {
        Args: { _doctor_id: string; _limit?: number; _query: string }
        Returns: {
          brand_name: string
          composition: string
          form: string
          generic_name: string
          id: string
          schedule_class: string
          strength: string
          verified: boolean
        }[]
      }
      search_pharmacy_for_prescribing: {
        Args: { _doctor_id: string; _limit?: number; _query: string }
        Returns: {
          expiring_90_qty: number
          form: string
          generic_name: string
          item_id: string
          mrp: number
          name: string
          nearest_expiry: string
          schedule_class: string
          sellable_qty: number
          strength: string
        }[]
      }
      seat_order_quote: {
        Args: { _doctor_id: string; _qty: number }
        Returns: Json
      }
      send_plan_expiry_notifications: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      send_trial_warning_notifications: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      set_clinic_doctor_limit: {
        Args: { _doctor_id: string; _limit: number; _reason?: string }
        Returns: Json
      }
      set_clinic_doctor_seats: {
        Args: { _doctor_id: string; _extra: number; _reason: string }
        Returns: Json
      }
      set_clinic_slug: { Args: { _slug: string }; Returns: Json }
      set_custom_plan_appointments_limit: {
        Args: { _doctor_id: string; _limit: number }
        Returns: undefined
      }
      set_discount_campaign_active: {
        Args: { _active: boolean; _id: string }
        Returns: undefined
      }
      set_doctor_easebuzz_split_label: {
        Args: { _doctor_id: string; _label: string }
        Returns: Json
      }
      set_erx_clinic_prefs: {
        Args: { _kb_suggestions: boolean }
        Returns: undefined
      }
      set_erx_kb_settings: { Args: { _changes: Json }; Returns: Json }
      set_erx_rule_enabled: {
        Args: { _enabled: boolean; _id: string }
        Returns: undefined
      }
      set_erx_settings: { Args: { _changes: Json }; Returns: Json }
      set_mr_commission_override: {
        Args: {
          _max_cycles: number
          _mr_id: string
          _reason: string
          _tier1_percent: number
          _tier2_percent: number
        }
        Returns: undefined
      }
      set_mr_commission_settings: {
        Args: { _values: Json }
        Returns: undefined
      }
      set_mr_status: {
        Args: { _mr_id: string; _status: string }
        Returns: undefined
      }
      set_multi_doctor_settings: { Args: { _changes: Json }; Returns: Json }
      set_patient_clinical_flags: {
        Args: {
          _kidney: string
          _lactating: boolean
          _patient_id: string
          _pregnancy: string
        }
        Returns: undefined
      }
      set_patient_import_override: {
        Args: {
          _doctor_id: string
          _mode: string
          _reason?: string
          _until?: string
        }
        Returns: undefined
      }
      set_pharmacy_dispensing_mode: {
        Args: { _mode: string }
        Returns: undefined
      }
      set_pharmacy_gst_rate: {
        Args: {
          _effective_from: string
          _item_id: string
          _rate_percent: number
        }
        Returns: string
      }
      set_pharmacy_gst_rate_bulk: {
        Args: {
          _effective_from: string
          _item_ids: string[]
          _rate_percent: number
        }
        Returns: number
      }
      set_pharmacy_license_details: {
        Args: {
          _license_expiry: string
          _license_number: string
          _pharmacist_reg_expiry: string
          _pharmacist_reg_number: string
        }
        Returns: undefined
      }
      set_pharmacy_migration_mode: {
        Args: { _on: boolean }
        Returns: undefined
      }
      set_pharmacy_supplier_terms: {
        Args: {
          _credit_days: number
          _drug_licence_no: string
          _notes: string
          _supplier_id: string
        }
        Returns: undefined
      }
      set_practitioner_status: {
        Args: { _id: string; _is_active: boolean; _is_bookable: boolean }
        Returns: Json
      }
      set_primary_practitioner: { Args: { _id: string }; Returns: Json }
      set_referral_discount_settings: {
        Args: { _changes: Json }
        Returns: undefined
      }
      set_service_practitioners: {
        Args: { _practitioner_ids: string[]; _service_id: string }
        Returns: Json
      }
      settle_plan_payment: { Args: { _payment_id: string }; Returns: undefined }
      slot_lock_key: {
        Args: {
          _date: string
          _practitioner_id: string
          _time: string
          _type: string
        }
        Returns: number
      }
      slug_is_reserved: { Args: { _slug: string }; Returns: boolean }
      slug_is_valid: { Args: { _slug: string }; Returns: boolean }
      social_marketing_missing: {
        Args: {
          r: Omit<
            Database["public"]["Tables"]["custom_plan_social_marketing"]["Row"],
            Database["public"]["Tables"]["custom_plan_social_marketing"]["ComputedFields"]
          >
        }
        Returns: string[]
      }
      social_marketing_plan_live: {
        Args: { _doctor_id: string }
        Returns: boolean
      }
      staff_doctor_id: { Args: { _user_id: string }; Returns: string }
      staff_has_permission: {
        Args: { _permission: string; _user_id: string }
        Returns: boolean
      }
      start_batch_recall: {
        Args: { _batch_id: string; _note?: string; _reason_code: string }
        Returns: Json
      }
      storage_patient_object_visible: {
        Args: { _name: string }
        Returns: boolean
      }
      submit_mr_ticket: {
        Args: { _category: string; _message: string; _subject: string }
        Returns: string
      }
      submit_plan_request: {
        Args: {
          _add: string[]
          _appointments_limit?: number
          _note?: string
          _remove: string[]
          _social_marketing?: boolean
        }
        Returns: string
      }
      submit_verification_request: {
        Args: { _certificate_path?: string; _council: string }
        Returns: Json
      }
      suggest_clinic_slug: {
        Args: { _city?: string; _clinic_name: string }
        Returns: string
      }
      sweep_mr_commissions: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      sync_prescription_medications: {
        Args: { _prescription_id: string }
        Returns: Json
      }
      token_lookup_blocked: {
        Args: { _doctor_id: string; _phone: string }
        Returns: boolean
      }
      token_lookup_failed: {
        Args: { _doctor_id: string; _phone: string }
        Returns: undefined
      }
      token_lookup_ok: {
        Args: { _doctor_id: string; _phone: string }
        Returns: undefined
      }
      touch_staff_login: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      touch_team_login: { Args: Record<PropertyKey, never>; Returns: undefined }
      uncount_patient_visit: {
        Args: { _appt: string; _pid: string }
        Returns: undefined
      }
      update_custom_plan_terms: {
        Args: { _doctor_id: string; _price: number; _valid_until: string }
        Returns: undefined
      }
      update_mr_invite: {
        Args: {
          _city: string
          _clinic_name: string
          _contact_consent: boolean
          _doctor_name: string
          _id: string
          _notes: string
          _phone: string
          _specialty: string
          _state: string
          _suggested_plan: string
        }
        Returns: Json
      }
      update_my_mr_profile:
        | {
            Args: {
              _city: string
              _company: string
              _email: string
              _full_name: string
              _state: string
            }
            Returns: undefined
          }
        | {
            Args: {
              _city: string
              _company: string
              _full_name: string
              _state: string
            }
            Returns: undefined
          }
      update_my_practitioner_profile: {
        Args: { _bio?: string; _photo_url?: string; _signature_url?: string }
        Returns: Json
      }
      update_po_status: {
        Args: { _po_id: string; _status: string }
        Returns: undefined
      }
      upsert_discount_campaign: {
        Args: { _data: Json; _id: string }
        Returns: string
      }
      upsert_erx_rule: { Args: { _rule: Json }; Returns: string }
      upsert_pharmacy_batch_from_grn_line: {
        Args: {
          _batch_number: string
          _cost_price: number
          _doctor_id: string
          _expiry_date: string
          _grn_line_id: string
          _item_id: string
          _manufacturing_date: string
          _mrp: number
          _qty: number
          _shelf_location: string
        }
        Returns: string
      }
      upsert_pharmacy_item: {
        Args: {
          _barcode?: string
          _brand_name: string
          _form: string
          _generic_name: string
          _hsn_code: string
          _id: string
          _manufacturer: string
          _max_stock_level?: number
          _name: string
          _pack_size: number
          _reorder_level: number
          _reorder_qty: number
          _schedule_class: string
          _shelf_location: string
          _strength: string
          _unit_of_measure: string
        }
        Returns: string
      }
      upsert_pharmacy_supplier: {
        Args: {
          _address: string
          _contact_person: string
          _email: string
          _gstin: string
          _id: string
          _is_active?: boolean
          _name: string
          _phone: string
        }
        Returns: string
      }
      upsert_practitioner: { Args: { _data: Json; _id: string }; Returns: Json }
      verify_indexnow_worker_secret: {
        Args: { _secret: string }
        Returns: boolean
      }
      verify_prescription: { Args: { _code: string }; Returns: Json }
      verify_whatsapp_worker_secret: {
        Args: { _secret: string }
        Returns: boolean
      }
      whatsapp_daytime: { Args: { _ts: string }; Returns: string }
      whatsapp_enqueue: {
        Args: {
          _appointment_id: string
          _dedupe: string
          _doctor_id: string
          _payload?: Json
          _run_after?: string
          _template: string
        }
        Returns: undefined
      }
      whatsapp_enqueue_queue_alerts: {
        Args: { _date: string; _doctor_id: string; _practitioner_id: string }
        Returns: undefined
      }
      withdraw_plan_request: {
        Args: { _request_id: string }
        Returns: undefined
      }
      write_off_expired_stock: {
        Args: { _batch_ids: string[]; _reason?: string }
        Returns: number
      }
    }
    Enums: {
      allergy_severity: "mild" | "moderate" | "severe"
      allergy_type: "drug" | "food" | "other"
      app_role: "admin" | "doctor" | "staff"
      appointment_status:
        | "pending"
        | "confirmed"
        | "completed"
        | "cancelled"
        | "no_show"
      checkup_frequency:
        | "weekly"
        | "every_15_days"
        | "monthly"
        | "every_3_months"
        | "every_6_months"
        | "yearly"
        | "custom"
      condition_status: "active" | "under_treatment" | "resolved" | "unknown"
      medical_document_type:
        | "lab_report"
        | "xray"
        | "mri"
        | "ct_scan"
        | "previous_prescription"
        | "other"
        | "discharge_summary"
        | "ecg"
        | "ultrasound"
      medication_status: "active" | "completed"
      notification_channel: "whatsapp" | "sms" | "in_app"
      notification_status:
        | "pending"
        | "processing"
        | "sent"
        | "failed"
        | "simulated"
      payment_status: "pending" | "paid" | "refunded" | "pay_at_clinic"
      payment_txn_status:
        | "created"
        | "authorized"
        | "captured"
        | "failed"
        | "refunded"
        | "abandoned"
      payout_status:
        | "pending"
        | "processing"
        | "processed"
        | "failed"
        | "cancelled"
      plan_status: "trial" | "active" | "expired" | "cancelled"
      reminder_status: "active" | "paused" | "completed" | "cancelled"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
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
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {
      allergy_severity: ["mild", "moderate", "severe"],
      allergy_type: ["drug", "food", "other"],
      app_role: ["admin", "doctor", "staff"],
      appointment_status: [
        "pending",
        "confirmed",
        "completed",
        "cancelled",
        "no_show",
      ],
      checkup_frequency: [
        "weekly",
        "every_15_days",
        "monthly",
        "every_3_months",
        "every_6_months",
        "yearly",
        "custom",
      ],
      condition_status: ["active", "under_treatment", "resolved", "unknown"],
      medical_document_type: [
        "lab_report",
        "xray",
        "mri",
        "ct_scan",
        "previous_prescription",
        "other",
        "discharge_summary",
        "ecg",
        "ultrasound",
      ],
      medication_status: ["active", "completed"],
      notification_channel: ["whatsapp", "sms", "in_app"],
      notification_status: [
        "pending",
        "processing",
        "sent",
        "failed",
        "simulated",
      ],
      payment_status: ["pending", "paid", "refunded", "pay_at_clinic"],
      payment_txn_status: [
        "created",
        "authorized",
        "captured",
        "failed",
        "refunded",
        "abandoned",
      ],
      payout_status: [
        "pending",
        "processing",
        "processed",
        "failed",
        "cancelled",
      ],
      plan_status: ["trial", "active", "expired", "cancelled"],
      reminder_status: ["active", "paused", "completed", "cancelled"],
    },
  },
} as const
