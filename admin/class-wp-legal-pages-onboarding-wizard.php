<?php
/**
 * Onboarding wizard: saved progress, rendering and the AJAX handlers.
 *
 * @package Wplegalpages
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Full-screen onboarding wizard shown on the plugin screens.
 */
class WP_Legal_Pages_Onboarding_Wizard {

	/**
	 * Progress option, per plugin (Cookie Consent keeps its own). Kept on deactivation, deleted on uninstall.
	 */
	const OPTION = 'wplp_onboarding_wizard_lp';

	/**
	 * AJAX action that saves progress. Not Cookie Consent's 'wplp_wizard_save': with both plugins active,
	 * its handler would run instead.
	 */
	const AJAX_ACTION = 'wplp_lp_wizard_save';

	/**
	 * AJAX action that saves the business details from the "Generate policy" step.
	 */
	const DETAILS_ACTION = 'wplp_lp_wizard_save_details';

	/**
	 * The only screen where the wizard opens by itself.
	 */
	const AUTO_OPEN_PAGE = 'legal-pages';

	/**
	 * Every status. 'not_started' and 'in_progress' open the wizard by itself; 'completed' comes with the last step,
	 * and then neither the wizard nor its setup card is shown any more.
	 */
	const STATUSES = array( 'not_started', 'in_progress', 'dismissed', 'completed' );

	/**
	 * Statuses the browser may save: "Resume Setup" and closing the wizard.
	 */
	const CLIENT_STATUSES = array( 'in_progress', 'dismissed' );

	/**
	 * Steps, in order.
	 */
	const STEPS = array( 'connect', 'policy' );

	/**
	 * Business details the "Generate policy" step edits: their lp_general key => maximum length.
	 * The same settings the Settings tab edits and the policy templates use; nothing else in lp_general is touched.
	 */
	const DETAIL_FIELDS = array(
		'domain'   => 255,
		'business' => 200,
		'trading'  => 200,
		'phone'    => 30,
		'email'    => 254,
	);

	/**
	 * Saved progress, with defaults for a fresh install and anything invalid.
	 *
	 * @return array { status, current_step, updated_at }
	 */
	public static function get_state() {
		$stored = get_option( self::OPTION );
		$state  = array_merge(
			array(
				'status'       => 'not_started',
				'current_step' => 'connect',
				'updated_at'   => 0,
			),
			is_array( $stored ) ? $stored : array()
		);

		if ( ! in_array( $state['status'], self::STATUSES, true ) ) {
			$state['status'] = 'not_started';
		}
		if ( ! in_array( $state['current_step'], self::STEPS, true ) ) {
			$state['current_step'] = 'connect';
		}

		return $state;
	}

	/**
	 * The business details as saved in lp_general. The domain defaults to the site address, as on the Settings tab.
	 *
	 * @return array Field => value, for each of DETAIL_FIELDS.
	 */
	public static function get_details() {
		$general = get_option( 'lp_general' );
		$details = array();
		foreach ( array_keys( self::DETAIL_FIELDS ) as $key ) {
			$details[ $key ] = ( is_array( $general ) && isset( $general[ $key ] ) && is_scalar( $general[ $key ] ) ) ? (string) $general[ $key ] : '';
		}
		if ( '' === $details['domain'] ) {
			$details['domain'] = home_url();
		}

		return $details;
	}

	/**
	 * Messages for the form, shared by the server checks and the browser checks (localized to the script).
	 *
	 * @return array Message key => text.
	 */
	public static function messages() {
		return array(
			'domain_required' => __( 'Enter your website\'s domain name.', 'wplegalpages' ),
			'domain_invalid'  => __( 'Enter a valid domain, like example.com or https://example.com.', 'wplegalpages' ),
			'email_required'  => __( 'Enter an email address.', 'wplegalpages' ),
			'email_invalid'   => __( 'Enter a valid email address, like name@example.com.', 'wplegalpages' ),
			'phone_invalid'   => __( 'Enter a valid phone number: 7 to 15 digits, optionally with +, spaces, dashes, dots or brackets.', 'wplegalpages' ),
			/* translators: %d: maximum number of characters. */
			'too_long'        => __( 'Use %d characters or fewer.', 'wplegalpages' ),
			'save_failed'     => __( 'Your details couldn\'t be saved. Check your connection and try again.', 'wplegalpages' ),
			'session_expired' => __( 'Your session has expired. Reload the page and try again.', 'wplegalpages' ),
		);
	}

	/**
	 * Checks the business details. Domain and email are required; phone is checked when given.
	 * The browser runs the same checks (admin/js/wplp-onboarding-wizard.js); keep them in step.
	 *
	 * @param array $values Field => sanitized value, for each of DETAIL_FIELDS.
	 * @return array Field => error message, for the fields that fail.
	 */
	public static function validate_details( $values ) {
		$messages = self::messages();
		$errors   = array();

		foreach ( self::DETAIL_FIELDS as $key => $max ) {
			if ( mb_strlen( $values[ $key ] ) > $max ) {
				$errors[ $key ] = sprintf( $messages['too_long'], $max );
			}
		}
		if ( ! isset( $errors['domain'] ) ) {
			if ( '' === $values['domain'] ) {
				$errors['domain'] = $messages['domain_required'];
			} elseif ( ! self::is_valid_domain( $values['domain'] ) ) {
				$errors['domain'] = $messages['domain_invalid'];
			}
		}
		if ( ! isset( $errors['email'] ) ) {
			if ( '' === $values['email'] ) {
				$errors['email'] = $messages['email_required'];
			} elseif ( ! is_email( $values['email'] ) ) {
				$errors['email'] = $messages['email_invalid'];
			}
		}
		if ( ! isset( $errors['phone'] ) && '' !== $values['phone'] && ! self::is_valid_phone( $values['phone'] ) ) {
			$errors['phone'] = $messages['phone_invalid'];
		}

		return $errors;
	}

	/**
	 * A domain (example.com), optionally as an http(s) address with a port or path. "localhost" is allowed
	 * because it's what a local site's address contains.
	 *
	 * @param string $value Domain or address.
	 * @return bool
	 */
	private static function is_valid_domain( $value ) {
		if ( preg_match( '/\s/', $value ) ) {
			return false;
		}
		$host = wp_parse_url( preg_match( '#^https?://#i', $value ) ? $value : 'https://' . $value, PHP_URL_HOST );
		if ( ! is_string( $host ) ) {
			return false;
		}

		// Labels of letters, digits and inner hyphens, then a top-level domain. \p{L} lets international domains through.
		return 'localhost' === strtolower( $host )
			|| (bool) preg_match( '/^(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?\.)+(?:\p{L}{2,63}|xn--[a-z0-9-]{1,59})$/iu', $host );
	}

	/**
	 * 7 to 15 digits (the international maximum), with an optional leading + and spaces, dashes, dots or brackets.
	 *
	 * @param string $value Phone number.
	 * @return bool
	 */
	private static function is_valid_phone( $value ) {
		$digits = preg_match_all( '/\d/', $value );

		return (bool) preg_match( '/^\+?[\d\s().-]+$/', $value ) && $digits >= 7 && $digits <= 15;
	}

	/**
	 * The step the wizard is on. A connected site is past Connect.
	 *
	 * @param string $current_step The saved step.
	 * @param bool   $is_connected Whether the WPLP account is connected.
	 * @return string
	 */
	private static function get_current_step( $current_step, $is_connected ) {
		return $is_connected ? 'policy' : $current_step;
	}

	/**
	 * Prints the setup card, which opens the wizard. Called from the plugin screens' templates, once the terms
	 * are accepted. Needs render() first, for the styles and the script. Not shown once the wizard is completed.
	 *
	 * @param mixed $is_connected See render().
	 */
	public static function render_card( $is_connected ) {
		$state = self::get_state();
		if ( 'completed' === $state['status'] ) {
			return;
		}
		$is_connected = filter_var( $is_connected, FILTER_VALIDATE_BOOLEAN );
		$current_step = self::get_current_step( $state['current_step'], $is_connected );

		include plugin_dir_path( __FILE__ ) . 'partials/wplp-onboarding-wizard-card.php';
	}

	/**
	 * Prints the wizard. Called from the plugin screens' templates, before their navbar, once the terms are accepted.
	 * Once completed it can't be run again, so nothing is printed or loaded.
	 *
	 * @param mixed $is_connected WP_Legal_Pages_Settings::is_connected(). The connection is shared with
	 * Cookie Consent, so connecting there also skips the Connect step here.
	 */
	public static function render( $is_connected ) {
		$state = self::get_state();
		if ( 'completed' === $state['status'] ) {
			return;
		}
		$is_connected = filter_var( $is_connected, FILTER_VALIDATE_BOOLEAN );
		$current_step = self::get_current_step( $state['current_step'], $is_connected );
		$details      = self::get_details();

		// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- only reads the screen slug.
		$page      = isset( $_GET['page'] ) ? sanitize_key( wp_unslash( $_GET['page'] ) ) : '';
		$auto_open = self::AUTO_OPEN_PAGE === $page && in_array( $state['status'], array( 'not_started', 'in_progress' ), true );

		// Screens enqueue from their render callback, after <head>, so WordPress would only print this
		// stylesheet in the footer and an auto-opened wizard would show unstyled until then.
		wp_enqueue_style( 'wplegalpages-onboarding-wizard', WPL_LITE_PLUGIN_URL . 'admin/css/wplp-onboarding-wizard.css', array(), WPL_LITE_PLUGIN_VERSION );
		wp_print_styles( 'wplegalpages-onboarding-wizard' );
		wp_enqueue_script( 'wplegalpages-onboarding-wizard', WPL_LITE_PLUGIN_URL . 'admin/js/wplp-onboarding-wizard.js', array( 'jquery' ), WPL_LITE_PLUGIN_VERSION, true );
		wp_localize_script( 'wplegalpages-onboarding-wizard', 'wplpWizardMessages', self::messages() );

		include plugin_dir_path( __FILE__ ) . 'partials/wplp-onboarding-wizard.php';
	}

	/**
	 * AJAX (wplp_lp_wizard_save): saves a status and/or a step. Uses the screens' wplp_localize_data nonce.
	 */
	public static function ajax_save() {
		check_ajax_referer( 'wp-legal-pages' );
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_send_json_error( null, 403 );
		}

		$state = self::get_state();
		// A tab still open from before must not bring a completed wizard back.
		if ( 'completed' === $state['status'] ) {
			wp_send_json_success( $state );
		}

		$changed = false;
		$fields  = array(
			'status'       => self::CLIENT_STATUSES,
			'current_step' => self::STEPS,
		);
		foreach ( $fields as $key => $allowed ) {
			if ( ! isset( $_POST[ $key ] ) ) {
				continue;
			}
			$value = sanitize_key( wp_unslash( $_POST[ $key ] ) );
			if ( ! in_array( $value, $allowed, true ) ) {
				wp_send_json_error( null, 400 );
			}
			$state[ $key ] = $value;
			$changed       = true;
		}
		if ( ! $changed ) {
			wp_send_json_error( null, 400 );
		}

		$state['updated_at'] = time();
		update_option( self::OPTION, $state, false );
		wp_send_json_success( $state );
	}

	/**
	 * AJAX (wplp_lp_wizard_save_details): checks the business details and saves them to lp_general.
	 * Invalid input gets a 400 with { errors: { field: message } }; nothing is saved then.
	 */
	public static function ajax_save_details() {
		check_ajax_referer( 'wp-legal-pages' );
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_send_json_error( null, 403 );
		}

		$values = array();
		foreach ( array_keys( self::DETAIL_FIELDS ) as $key ) {
			$values[ $key ] = ( isset( $_POST[ $key ] ) && is_string( $_POST[ $key ] ) ) ? sanitize_text_field( wp_unslash( $_POST[ $key ] ) ) : '';
		}

		$errors = self::validate_details( $values );
		if ( $errors ) {
			wp_send_json_error( array( 'errors' => $errors ), 400 );
		}
		$values['email'] = sanitize_email( $values['email'] );

		$general = get_option( 'lp_general' );
		update_option( 'lp_general', array_merge( is_array( $general ) ? $general : array(), $values ) );
		wp_send_json_success( $values );
	}
}
