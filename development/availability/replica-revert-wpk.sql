-- Takes wp_k back out of a DISPOSABLE local replica so an edited migration can be applied again. Never a cloud target.
\set ON_ERROR_STOP on
begin;
drop trigger if exists wpk_fill_request on eps.availability_requests;
drop trigger if exists wpk_answer_to_project on eps.availability_requests;
drop policy if exists wpk_availability_requests_project on eps.availability_requests;
drop policy if exists wpk_assignments_gateway_read on eps.assignments;
revoke select(id,workspace_candidate_id) on eps.assignments from eps_guest_owner;
revoke delete on eps.availability_requests from eps_review_owner;
drop function if exists public.eps_set_project_availability(uuid,jsonb,text),public.eps_list_project_availability(uuid),eps.wpk_answer_to_project(),eps.wpk_fill_request(),
 eps.wpk_push_to_clients(uuid,uuid,uuid),eps.wpk_date(jsonb,text),eps.wpk_client_note(date,date),eps.wpk_availability_dto(eps.project_availability);
drop table if exists eps.project_availability;
commit;
