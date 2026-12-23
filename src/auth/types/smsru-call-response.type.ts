export type SmsruCallResponse = {
  status: string;
  code: number;
  call_id: string;
  balance: number;
  cost: number;
};

export type SmsruReverseCallAddResponse = {
  status: string;
  status_code: number;
  check_id: string;
  call_phone: string;
  call_phone_html: string;
};
