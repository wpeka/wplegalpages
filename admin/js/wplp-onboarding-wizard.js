/**
 * Onboarding wizard: steps, skip confirmation, the business details and policy questions, and saving progress.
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
		loadQuestions();
	}

	/*
	 * Page 2 shows the API's questions (labels and defaults). When none were cached on the server, the page
	 * has the built-in copy and this asks for the API's once the wizard opens, while page 1 is filled in.
	 * They're swapped in only if page 2 hasn't been shown yet, so nothing changes under the user. If the
	 * request fails, the built-in questions stay; Generate accepts either.
	 */
	var questionsRequested = false;
	function loadQuestions() {
		var $questions = $wizard.find('.wplp-wizard-questions[data-questions="pending"]');
		if (questionsRequested || !$questions.length) {
			return;
		}
		questionsRequested = true;
		post({ action: 'wplp_lp_wizard_questions' }).done(function (response) {
			var html = response && response.success && response.data && response.data.html;
			if (typeof html === 'string' && html && $questions.closest('.wplp-wizard-page').prop('hidden')) {
				$questions.html(html).removeAttr('data-questions');
			}
		});
	}

	// While Generate runs, the wizard stays open and on page 2: closing would save "dismissed" over the
	// "completed" the server is about to save, and hide any error.
	function isGenerating() {
		return $wizard.find('.wplp-wizard-generate').hasClass('is-loading');
	}
	wizard.addEventListener('cancel', function (e) {
		if (isGenerating()) {
			e.preventDefault();
		}
	});

	// However it's closed (Exit Setup, Esc, ...), it stays closed until "Resume Setup" on the setup card,
	// which is hidden until the wizard is first exited.
	wizard.addEventListener('close', function (e) {
		if (e.target === wizard) {
			$('.wplp-setup-card').prop('hidden', false);
			save({ status: 'dismissed' });
		}
	});

	$wizard.on('click', '.wplp-wizard-exit', function () {
		if (!isGenerating()) {
			wizard.close();
		}
	});
	$wizard.on('click', '.wplp-wizard-skip', function () {
		skipDialog.showModal();
	});
	$wizard.on('click', '.wplp-wizard-skip-confirm', function () {
		goTo('policy');
	});
	$wizard.on('click', '.wplp-wizard-back', function () {
		if (!isGenerating()) {
			showPage(1);
		}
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
	 * Page 1, the business details. The checks mirror WP_Legal_Pages_Onboarding_Wizard::validate_details(),
	 * which runs again on Generate; its messages are shown the same way. Next saves nothing: both pages
	 * are sent together by Generate on page 2.
	 */
	var $form = $wizard.find('.wplp-wizard-details');
	var form = $form[0];
	var $inputs = $form.find('.wplp-wizard-input');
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

	function focusFirstError() {
		$inputs.filter('[aria-invalid="true"]').first().trigger('focus');
	}

	$form.on('input', '.wplp-wizard-input', function () {
		if (checkAsTyped) {
			setError(this, check(this));
		}
	});

	// Checks page 1; true when every field is fine.
	function checkDetails() {
		var valid = true;
		$inputs.each(function () {
			var message = check(this);
			setError(this, message);
			valid = valid && !message;
		});
		return valid;
	}

	// Next, the Enter key in a field, ...
	$form.on('submit', function (e) {
		e.preventDefault();
		checkAsTyped = true;
		if (checkDetails()) {
			showPage(2);
		} else {
			focusFirstError();
		}
	});

	/*
	 * Page 2, the policy questions. Generate sends both pages to wplp_lp_wizard_generate, which saves them,
	 * creates the page and answers with its editor link.
	 */
	var $sections = $wizard.find('.wplp-wizard-sections');
	var $sectionsAlert = $sections.find('.wplp-wizard-alert');
	var $generate = $sections.find('.wplp-wizard-generate');

	// A radio group's error, shown under the group; the fieldset points at it with aria-describedby.
	function setGroupError(name, message) {
		var $group = $sections.find('[data-group="' + name + '"]');
		if (!$group.length) {
			return false;
		}
		$('#wplp-wizard-' + name + '-error').text(message || '').prop('hidden', !message);
		$group.toggleClass('is-invalid', !!message);
		// On the radios too: screen readers announce it when one gets focus.
		$group.find('input').attr('aria-invalid', message ? 'true' : null);
		return true;
	}

	// Checks every radio group has an answer; true when they all do.
	function checkGroups() {
		var valid = true;
		$sections.find('[data-group]').each(function () {
			var name = this.getAttribute('data-group');
			var answered = $(this).find('input[type="radio"]:checked').length > 0;
			setGroupError(name, answered ? '' : messages.answer_required);
			valid = valid && answered;
		});
		return valid;
	}

	function focusFirstGroupError() {
		$sections.find('.wplp-wizard-question.is-invalid').first().find('input').first().trigger('focus');
	}

	$sections.on('change', 'input[type="radio"]', function () {
		setGroupError(this.name, '');
	});

	$sections.on('submit', function (e) {
		e.preventDefault();
		if ($generate.hasClass('is-loading')) {
			return;
		}
		$sectionsAlert.text('').prop('hidden', true);

		// Page 1 may have changed since Next (Back, then Generate): it's checked again here.
		checkAsTyped = true;
		if (!checkDetails()) {
			showPage(1);
			focusFirstError();
			return;
		}
		if (!checkGroups()) {
			focusFirstGroupError();
			return;
		}

		var data = { action: 'wplp_lp_wizard_generate' };
		$inputs.each(function () {
			data[this.name] = $.trim(this.value);
		});
		$sections.find('input:checked').each(function () {
			data[this.name] = this.value;
		});
		$generate.addClass('is-loading').attr('aria-busy', 'true');

		post(data)
			.done(function (response) {
				if (!response || !response.success) {
					fail(messages.save_failed);
					return;
				}
				var url = response.data && response.data.url;
				var target = null;
				try {
					target = url ? new URL(url, window.location.href) : null;
				} catch (err) {
					target = null;
				}
				// The editor is on this site; anything else isn't followed. The policy is saved either way.
				if (!target || target.origin !== window.location.origin) {
					fail(messages.saved_elsewhere);
					return;
				}
				// The spinner stays until the editor loads.
				window.location.assign(target.href);
			})
			.fail(function (xhr) {
				var body = xhr.responseJSON && xhr.responseJSON.data;
				var errors = body && body.errors;
				if (errors) {
					var onDetails = false;
					var shown = false;
					$.each(errors, function (name, message) {
						if (form.elements[name]) {
							setError(form.elements[name], message);
							onDetails = shown = true;
						} else if (setGroupError(name, message)) {
							shown = true;
						}
					});
					if (!shown) {
						fail(messages.save_failed);
						return;
					}
					$generate.removeClass('is-loading').removeAttr('aria-busy');
					if (onDetails) {
						showPage(1);
						focusFirstError();
					} else {
						focusFirstGroupError();
					}
					return;
				}
				// check_ajax_referer() answers -1 when the nonce has expired.
				fail(xhr.status === 403 && xhr.responseText === '-1' ? messages.session_expired : ((body && body.message) || messages.save_failed));
			});

		function fail(message) {
			$generate.removeClass('is-loading').removeAttr('aria-busy');
			$sectionsAlert.text(message).prop('hidden', false);
			$sectionsAlert[0].scrollIntoView({ block: 'nearest' });
		}
	});

	// Opened on load by the inline script.
	if (wizard.open) {
		focusStep();
		loadQuestions();
	}

	// For the later steps.
	window.wplpWizard = { open: open, goTo: goTo };
});
