export interface BookingCoverScope {
  endpoint_id: string;
  absent_email: string;
  start_at: number;
  end_at: number;
}

export interface BookingCoverCandidate {
  email: string;
  name: string;
}

export interface BookingCoverAppointment {
  booking_id: string;
  title: string;
  start_at: number;
  end_at: number;
  revision: string;
  candidates: BookingCoverCandidate[];
}

export interface BookingCoverReview {
  time_zone: string;
  appointments: BookingCoverAppointment[];
}

export interface BookingCoverApplyRequest extends BookingCoverScope {
  request_id: string;
  transfers: Array<{ booking_id: string; revision: string; replacement_email: string }>;
}

export interface BookingCoverApplyResult {
  transfers: Array<{
    booking_id: string;
    start_at: number;
    end_at: number;
    previous_host: string;
    new_host: string;
  }>;
  recorded_at: number;
}
