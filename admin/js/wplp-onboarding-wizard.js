/**
 * Onboarding wizard: steps, skip confirmation, the business details form and saving progress.
 *
 * The wizard and the skip confirmation are native <dialog> elements opened with showModal(). The
 * browser keeps focus inside the top one, makes everything behind it inert, closes it on Esc and
 * puts focus back afterwards. When the wizard opens on page load, an inline script right after its
 * markup opens it, so the screen behind never shows first.
 *
 * Connect runs the existing sign-in: wp-legalpages-admin-revamp.js binds .api-connect-to-account-btn on
 * load and reloads the page once the account is saved. The wizard then reopens on step 2.
 *
 * Requests use the wplp_localize_data global (ajaxurl, _ajax_nonce) from wp-legalpages-admin-revamp.js;
 * messages come from wplpWizardMessages (WP_Legal_Pages_Onboarding_Wizard::messages()).
 */
jQuery(function ($) {
	'use strict';

	var wizard = document.getElementById('wplp-onboarding-wizard');
	if (!wizard || typeof wplp_localize_data === 'undefined') {
		return;
	}
	var $wizard = $(wizard);
	var skipDialog = wizard.querySelector('.wplp-wizard-skip-dialog'); // Not there when connected.
	var messages = window.wplpWizardMessages || {};
	var saving = $.when();

	function post(data) {
		return $.post(wplp_localize_data.ajaxurl, $.extend({ _ajax_nonce: wplp_localize_data._ajax_nonce }, data));
	}

	// Saves progress. One request at a time, so they reach the server in the order they were made.
	function save(data) {
		var send = function () {
			return post($.extend({ action: 'wplp_lp_wizard_save' }, data));
		};
		saving = saving.then(send, send);
	}

	// Focus the step's title, so screen readers read the new step.
	function focusStep() {
		$wizard.find('.wplp-wizard-step:not([hidden]) .wplp-wizard-title').trigger('focus');
	}

	function goTo(step) {
		var $step = $wizard.find('.wplp-wizard-step[data-step="' + step + '"]');
		if (!$step.length) {
			return;
		}
		if (skipDialog && skipDialog.open) {
			skipDialog.close();
		}
		$wizard.find('.wplp-wizard-step').not($step).prop('hidden', true);
		$step.prop('hidden', false);
		// The setup card on the screen behind shows the same steps.
		$wizard.find('.wplp-wizard-stepper-item').add('.wplp-setup-card-step').removeAttr('aria-current')
			.filter('[data-step="' + step + '"]').attr('aria-current', 'step');
		wizard.scrollTop = 0;
		focusStep();
		save({ current_step: step });
	}

	// The pages inside the "Generate policy" step.
	function showPage(number) {
		var $page = $wizard.find('.wplp-wizard-page[data-page="' + number + '"]');
		$wizard.find('.wplp-wizard-page').not($page).prop('hidden', true);
		$page.prop('hidden', false);
		$page.find('.wplp-wizard-subtitle').trigger('focus');
	}

	function open() {
		if (!wizard.open) {
			wizard.showModal();
		}
		focusStep();
	}

	// However it's closed (Exit Setup, Finish, Esc, ...), it stays closed until "Resume Setup".
	wizard.addEventListener('close', function (e) {
		if (e.target === wizard) {
			save({ status: 'dismissed' });
		}
	});

	$wizard.on('click', '.wplp-wizard-exit, .wplp-wizard-close', function () {
		wizard.close();
	});
	$wizard.on('click', '.wplp-wizard-skip', function () {
		skipDialog.showModal();
	});
	$wizard.on('click', '.wplp-wizard-skip-confirm', function () {
		goTo('policy');
	});
	$wizard.on('click', '.wplp-wizard-back', function () {
		showPage(1);
	});
	// Back from the form to Connect, after a skip.
	$wizard.on('click', '[data-goto]', function () {
		goTo(this.getAttribute('data-goto'));
	});
	// "No", or a click on the dimmed area around the card.
	$(skipDialog).on('click', function (e) {
		if (e.target === skipDialog || $(e.target).closest('.wplp-wizard-skip-cancel').length) {
			skipDialog.close();
		}
	});

	// The sign-in shows its spinners on the screen behind the wizard, so show one on Connect while
	// its requests run (opening the sign-in window, then saving the account).
	var $connect = $wizard.find('.wplp-wizard-connect');
	$(document).on('ajaxSend ajaxComplete', function (e, xhr, settings) {
		if (/(^|&)action=wp_legal_pages_app_(start|store)_auth(&|$)/.test(settings.data)) {
			$connect.toggleClass('is-loading', e.type === 'ajaxSend');
		}
	});

	// "Resume Setup" on the setup card opens the wizard where it was left.
	$(document).on('click', '.wplp-wizard-start', function () {
		save({ status: 'in_progress' });
		open();
	});

	/*
	 * Business details form. The checks mirror WP_Legal_Pages_Onboarding_Wizard::validate_details(),
	 * which runs again on save; its messages are shown the same way.
	 */
	var $form = $wizard.find('.wplp-wizard-details');
	var form = $form[0];
	var $inputs = $form.find('.wplp-wizard-input');
	var $alert = $form.find('.wplp-wizard-alert');
	var $next = $form.find('.wplp-wizard-next');
	var checkAsTyped = false; // After the first Next, errors update as the user types.

	function isDomain(value) {
		var host;
		if (/\s/.test(value)) {
			return false;
		}
		try {
			host = new URL(/^https?:\/\//i.test(value) ? value : 'https://' + value).hostname;
		} catch (e) {
			return false;
		}
		// URL() turns international domains into xn-- (punycode) labels.
		return host === 'localhost' ||
			/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/i.test(host);
	}

	function isPhone(value) {
		var digits = (value.match(/\d/g) || []).length;
		return /^\+?[\d\s().-]+$/.test(value) && digits >= 7 && digits <= 15;
	}

	function isEmail(value) {
		return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
	}

	// The error message for a field, or '' when it's fine.
	function check(input) {
		var value = $.trim(input.value);
		if (value.length > input.maxLength) {
			return (messages.too_long || '').replace('%d', input.maxLength);
		}
		switch (input.name) {
			case 'domain':
				return value === '' ? messages.domain_required : (isDomain(value) ? '' : messages.domain_invalid);
			case 'email':
				return value === '' ? messages.email_required : (isEmail(value) ? '' : messages.email_invalid);
			case 'phone':
				return value === '' || isPhone(value) ? '' : messages.phone_invalid;
		}
		return '';
	}

	// Shows (or clears) a field's error; the input points at it with aria-describedby.
	function setError(input, message) {
		$('#' + input.id + '-error').text(message || '').prop('hidden', !message);
		if (message) {
			input.setAttribute('aria-invalid', 'true');
		} else {
			input.removeAttribute('aria-invalid');
		}
	}

	function showAlert(message) {
		$alert.text(message || '').prop('hidden', !message);
	}

	function focusFirstError() {
		$inputs.filter('[aria-invalid="true"]').first().trigger('focus');
	}

	$form.on('input', '.wplp-wizard-input', function () {
		if (checkAsTyped) {
			setError(this, check(this));
		}
	});

	// Next, the Enter key in a field, ...
	$form.on('submit', function (e) {
		e.preventDefault();
		if ($next.hasClass('is-loading')) {
			return;
		}
		checkAsTyped = true;
		showAlert('');

		var valid = true;
		$inputs.each(function () {
			var message = check(this);
			setError(this, message);
			valid = valid && !message;
		});
		if (!valid) {
			focusFirstError();
			return;
		}

		var data = { action: 'wplp_lp_wizard_save_details' };
		$inputs.each(function () {
			data[this.name] = $.trim(this.value);
		});
		$next.addClass('is-loading').attr('aria-busy', 'true');

		post(data)
			.done(function (response) {
				if (!response || !response.success) {
					showAlert(messages.save_failed);
					return;
				}
				// Show what was saved (the server trims and cleans the values).
				$.each(response.data, function (name, value) {
					if (form.elements[name]) {
						form.elements[name].value = value;
					}
				});
				showPage(2);
			})
			.fail(function (xhr) {
				var errors = xhr.responseJSON && xhr.responseJSON.data && xhr.responseJSON.data.errors;
				if (errors) {
					$.each(errors, function (name, message) {
						if (form.elements[name]) {
							setError(form.elements[name], message);
						}
					});
					focusFirstError();
					return;
				}
				// check_ajax_referer() answers -1 when the nonce has expired.
				showAlert(xhr.status === 403 && xhr.responseText === '-1' ? messages.session_expired : messages.save_failed);
			})
			.always(function () {
				$next.removeClass('is-loading').removeAttr('aria-busy');
			});
	});

	// Opened on load by the inline script.
	if (wizard.open) {
		focusStep();
	}

	// For the later steps.
	window.wplpWizard = { open: open, goTo: goTo };
});
