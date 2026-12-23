import { ElementRef } from '@angular/core';
import { HttpErrorResponse, HttpEventType, provideHttpClient } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormsModule } from '@angular/forms';
import { ProgressbarComponent } from '../progressbar/progressbar.component';
import { provideToastr, ToastrService } from 'ngx-toastr';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';

import { CheckboxComponent } from '../checkbox/checkbox.component';
import { ModalComponent } from '../modal/modal.component';
import { SystemInfo } from 'src/app/generated/models';
import { LocalStorageService } from 'src/app/local-storage.service';
import { LiveDataService } from 'src/app/services/live-data.service';
import { SystemApiService } from 'src/app/services/system.service';
import { getHttpErrorMessage } from 'src/app/utils/error-handler';
import { UpdateComponent } from './update.component';
import { GithubRelease, GithubUpdateService } from 'src/app/services/github-update.service';

describe('UpdateComponent', () => {
  let component: UpdateComponent;
  let fixture: ComponentFixture<UpdateComponent>;
  let systemService: SystemApiService;
  let toastrService: ToastrService;
  let firmwareInput: HTMLInputElement;
  let info: BehaviorSubject<SystemInfo>;
  let connectedSubject: Subject<boolean>;

  const createFile = (filename: string): File => new File(['firmware'], filename);
  const createFileSelectionEvent = (file: File): Event => ({
    target: { files: [file] },
  } as unknown as Event);

  beforeEach(() => {
    info = new BehaviorSubject<SystemInfo>({
      version: 'test',
      boardVersion: '600',
      otaButtonSupported: 1,
      otaButtonRequired: 1,
      otaUnlockRemaining: 0,
    } as SystemInfo);
    connectedSubject = new Subject<boolean>();

    TestBed.configureTestingModule({
      imports: [CheckboxComponent, ProgressbarComponent, FormsModule, UpdateComponent, ModalComponent],
      providers: [
        provideHttpClient(),
        provideToastr(),
        // Keep live polling from triggering a real page reload after a mocked upload.
        {
          provide: LiveDataService,
          useValue: {
            info$: info.asObservable(),
            connected$: connectedSubject.asObservable(),
          },
        },
      ]
    });
    fixture = TestBed.createComponent(UpdateComponent);
    component = fixture.componentInstance;
    systemService = TestBed.inject(SystemApiService);
    toastrService = TestBed.inject(ToastrService);
    fixture.detectChanges();

    firmwareInput = document.createElement('input');
    component.firmwareUpload = new ElementRef(firmwareInput);
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should stop listening for reload triggers when destroyed', () => {
    expect(info.observed).toBeTrue();
    expect(connectedSubject.observed).toBeTrue();

    fixture.destroy();

    expect(info.observed).toBeFalse();
    expect(connectedSubject.observed).toBeFalse();
  });

  it('should map board 312 to the MCN16R2 firmware', () => {
    expect(component.getExpectedFirmwareFilename('312')).toBe('esp-miner-mcn16r2.bin');
    expect(component.getExpectedFirmwareFilename(' 312 ')).toBe('esp-miner-mcn16r2.bin');
  });

  it('should map board 312 to the firmware matching its PSRAM size', () => {
    info.next({ ...info.value, freeHeapSpiram: 2 * 1024 * 1024 });
    expect(component.getExpectedFirmwareFilename('312')).toBe('esp-miner-mcn16r2.bin');

    info.next({ ...info.value, freeHeapSpiram: 6 * 1024 * 1024 });
    expect(component.getExpectedFirmwareFilename('312')).toBe('esp-miner-mcn16r8.bin');
  });

  it('should map every other board version to the MCN16R8 firmware', () => {
    ['302', '303', '600', 'unknown', '', undefined].forEach(boardVersion => {
      expect(component.getExpectedFirmwareFilename(boardVersion)).withContext(String(boardVersion)).toBe('esp-miner-mcn16r8.bin');
    });
  });

  it('should expose only the board-compatible module firmware as a release asset', () => {
    expect(component.isFirmwareReleaseAsset('esp-miner-mcn16r2.bin', '312')).toBeTrue();
    expect(component.isFirmwareReleaseAsset('esp-miner-mcn16r8.bin', '312')).toBeFalse();
    expect(component.isFirmwareReleaseAsset('esp-miner-mcn16r8.bin', '302')).toBeTrue();
    expect(component.isFirmwareReleaseAsset('esp-miner-mcn16r2.bin', '302')).toBeFalse();
    expect(component.isFirmwareReleaseAsset('esp-miner.bin', '312')).toBeFalse();
    expect(component.isFirmwareReleaseAsset('esp-miner.bin', '302')).toBeFalse();
  });

  it('should detect when a release lacks compatible firmware', () => {
    const assets = [
      { name: 'esp-miner.bin' },
      { name: 'esp-miner-mcn16r8.bin' },
      { name: 'www.bin' },
    ];

    expect(component.hasCompatibleFirmwareAsset(assets, '302')).toBeTrue();
    expect(component.hasCompatibleFirmwareAsset(assets, '312')).toBeFalse();
  });

  it('should route native file selections to the correct update handler', () => {
    const firmwareFile = createFile('esp-miner-mcn16r2.bin');
    const websiteFile = createFile('www.bin');
    const firmwareSpy = spyOn(component, 'otaUpdate');
    const websiteSpy = spyOn(component, 'otaWWWUpdate');

    component.onFileSelected(createFileSelectionEvent(firmwareFile), 'firmwareUpload', '312');
    component.onFileSelected(createFileSelectionEvent(websiteFile), 'websiteUpload');

    expect(firmwareSpy).toHaveBeenCalledOnceWith(firmwareFile, '312');
    expect(websiteSpy).toHaveBeenCalledOnceWith(websiteFile);
  });

  it('should upload matching module firmware immediately and clear the input', () => {
    info.next({ ...info.value, otaUnlockRemaining: 120 });
    const otaSpy = spyOn(systemService, 'performOTAUpdate').and.returnValue(of({ type: HttpEventType.Response, ok: true } as any));
    const mcn16r2File = createFile('esp-miner-mcn16r2.bin');
    const mcn16r8File = createFile('esp-miner-mcn16r8.bin');

    firmwareInput.value = 'selected';
    component.otaUpdate(mcn16r2File, '312');
    expect(firmwareInput.value).toBe('');

    firmwareInput.value = 'selected';
    component.otaUpdate(mcn16r8File, '302');

    expect(otaSpy).toHaveBeenCalledWith(mcn16r2File);
    expect(otaSpy).toHaveBeenCalledWith(mcn16r8File);
    expect(firmwareInput.value).toBe('');
    expect(component.pendingFirmwareFile).toBeNull();
  });

  it('should reject mismatched and non-firmware files', () => {
    info.next({ ...info.value, otaUnlockRemaining: 120 });
    const otaSpy = spyOn(systemService, 'performOTAUpdate');
    const errorSpy = spyOn(toastrService, 'error');

    component.otaUpdate(createFile('esp-miner-mcn16r8.bin'), '312');
    component.otaUpdate(createFile('esp-miner-mcn16r2.bin'), '302');
    component.otaUpdate(createFile('esp-miner-factory-lv07.bin'), '312');
    component.otaUpdate(createFile('www.bin'), '312');

    expect(otaSpy).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledTimes(4);
  });

  it('should require confirmation before uploading legacy firmware', () => {
    info.next({ ...info.value, otaUnlockRemaining: 120 });
    const otaSpy = spyOn(systemService, 'performOTAUpdate').and.returnValue(of({ type: HttpEventType.Response, ok: true } as any));
    const file = createFile('esp-miner.bin');

    component.otaUpdate(file, '312');

    expect(otaSpy).not.toHaveBeenCalled();
    expect(component.pendingFirmwareFile).toBe(file);
    expect(component.firmwareCompatibilityModal?.isVisible).toBeTrue();

    component.confirmLegacyFirmwareUpdate();

    expect(otaSpy).toHaveBeenCalledWith(file);
    expect(component.pendingFirmwareFile).toBeNull();
    expect(component.firmwareCompatibilityModal?.isVisible).toBeFalse();
  });

  it('should cancel a pending legacy firmware upload', () => {
    info.next({ ...info.value, otaUnlockRemaining: 120 });
    const otaSpy = spyOn(systemService, 'performOTAUpdate');

    component.otaUpdate(createFile('esp-miner.bin'), '302');
    component.cancelLegacyFirmwareUpdate();

    expect(otaSpy).not.toHaveBeenCalled();
    expect(component.pendingFirmwareFile).toBeNull();
    expect(component.firmwareCompatibilityModal?.isVisible).toBeFalse();
  });

  describe('OTA protection', () => {
    it('disables the protection setting on boards without BOOT and allows uploads', () => {
      info.next({ ...info.value, boardModel: '312', boardVersion: 'Custom LV07 Pro', otaButtonSupported: 0 });
      fixture.detectChanges();

      const checkbox: HTMLInputElement = fixture.nativeElement.querySelector('#otaButtonRequired');
      const browse: HTMLButtonElement = fixture.nativeElement.querySelector('button[aria-label="Browse firmware"]');
      expect(checkbox.checked).toBeFalse();
      expect(checkbox.disabled).toBeTrue();
      expect(browse.disabled).toBeFalse();
      expect(fixture.nativeElement.textContent).toContain('This model has no built-in BOOT button.');
      expect(fixture.nativeElement.textContent).toContain('(esp-miner-mcn16r2.bin)');
      expect(fixture.nativeElement.textContent).not.toContain('Updates are locked');

      const tooltipTarget = checkbox.closest('[tabindex="0"]')!;
      tooltipTarget.dispatchEvent(new FocusEvent('focusin'));
      expect(document.querySelector('app-tooltip-content')?.textContent).toContain('This model has no built-in BOOT button.');
      tooltipTarget.dispatchEvent(new FocusEvent('focusout'));

      const update = spyOn(systemService, 'updateSystem');
      const upload = spyOn(systemService, 'performOTAUpdate').and.returnValue(of());
      component.toggleOtaButtonRequired(true);
      const input: HTMLInputElement = fixture.nativeElement.querySelector('input[type="file"]');
      const selectedFiles = new DataTransfer();
      selectedFiles.items.add(createFile('esp-miner-mcn16r2.bin'));
      input.files = selectedFiles.files;
      input.dispatchEvent(new Event('change'));
      expect(update).not.toHaveBeenCalled();
      expect(upload).toHaveBeenCalledTimes(1);
    });

    it('blocks firmware and custom web UI uploads while locked', () => {
      info.next({ ...info.value, useCustomWWW: 1 });
      fixture.detectChanges();
      const service = TestBed.inject(SystemApiService);
      const firmware = spyOn(service, 'performOTAUpdate');
      const website = spyOn(service, 'performWWWOTAUpdate');
      component.otaUpdate(createFile('esp-miner-mcn16r2.bin'), '312');
      component.otaUpdate(createFile('esp-miner.bin'), '312');
      component.otaWWWUpdate(new File(['website'], 'www.bin'));
      expect(firmware).not.toHaveBeenCalled();
      expect(website).not.toHaveBeenCalled();
      expect(component.pendingFirmwareFile).toBeNull();
      expect(fixture.nativeElement.querySelector('input[type="file"]').disabled).toBeTrue();
      expect(fixture.nativeElement.querySelector('#otaButtonRequired').disabled).toBeTrue();
      const protection = spyOn(service, 'updateSystem');
      fixture.nativeElement.querySelector('label[for="otaButtonRequired"]').click();
      expect(protection).not.toHaveBeenCalled();
      expect(fixture.nativeElement.querySelector('#otaButtonRequired').checked).toBeTrue();
      const browse: HTMLButtonElement = fixture.nativeElement.querySelector('button[aria-label="Browse firmware"]');
      const fileInput: HTMLInputElement = fixture.nativeElement.querySelector('input[type="file"]');
      const openPicker = spyOn(fileInput, 'click');
      expect(browse.disabled).toBeTrue();
      expect(fixture.nativeElement.querySelector('button[aria-label="Browse custom web UI"]').disabled).toBeTrue();
      browse.click();
      expect(openPicker).not.toHaveBeenCalled();
    });

    it('unlocks controls on a button press and relocks when the window expires', () => {
      info.next({ ...info.value, useCustomWWW: 1, otaUnlockRemaining: 120 });
      fixture.detectChanges();
      expect(component.otaLocked).toBeFalse();
      expect(fixture.nativeElement.textContent).toContain('Updates are unlocked for 120 seconds');
      expect(fixture.nativeElement.querySelector('input[type="file"]').disabled).toBeFalse();
      expect(fixture.nativeElement.querySelector('#otaButtonRequired').disabled).toBeFalse();
      const browse: HTMLButtonElement = fixture.nativeElement.querySelector('button[aria-label="Browse firmware"]');
      const fileInput: HTMLInputElement = fixture.nativeElement.querySelector('input[type="file"]');
      const openPicker = spyOn(fileInput, 'click');
      expect(browse.disabled).toBeFalse();
      expect(fixture.nativeElement.querySelector('button[aria-label="Browse custom web UI"]').disabled).toBeFalse();
      browse.click();
      expect(openPicker).toHaveBeenCalledTimes(1);
      info.next({ ...info.value, otaUnlockRemaining: 0 });
      fixture.detectChanges();
      expect(component.otaLocked).toBeTrue();
      expect(fixture.nativeElement.querySelector('input[type="file"]').disabled).toBeTrue();
      expect(browse.disabled).toBeTrue();
      expect(fixture.nativeElement.querySelector('button[aria-label="Browse custom web UI"]').disabled).toBeTrue();
    });

    it('allows remote uploads when button protection is disabled', () => {
      info.next({ ...info.value, otaButtonRequired: 0 });
      const upload = spyOn(TestBed.inject(SystemApiService), 'performOTAUpdate').and.returnValue(of());
      component.otaUpdate(createFile('esp-miner-mcn16r2.bin'), '312');
      expect(upload).toHaveBeenCalled();
      expect(component.otaLocked).toBeFalse();
    });

    it('allows remote updates when legacy firmware omits BOOT protection fields', () => {
      info.next({ version: info.value.version, boardVersion: '312', useCustomWWW: 1 } as SystemInfo);
      fixture.detectChanges();

      expect(component.otaLocked).toBeFalse();
      expect(fixture.nativeElement.querySelector('button[aria-label="Browse firmware"]').disabled).toBeFalse();
      expect(fixture.nativeElement.querySelector('button[aria-label="Browse custom web UI"]').disabled).toBeFalse();
      expect(fixture.nativeElement.textContent).toContain('Remote updates are allowed.');
      expect(fixture.nativeElement.textContent).not.toContain('Updates are locked');
    });

    it('does not activate installed firmware while locked', () => {
      const activate = spyOn(TestBed.inject(SystemApiService), 'switchBootPartition');
      component.switchPartition('factory');
      expect(activate).not.toHaveBeenCalled();
    });

    it('shows the backend error if the unlock expires before an upload starts', () => {
      info.next({ ...info.value, otaUnlockRemaining: 1 });
      spyOn(TestBed.inject(SystemApiService), 'performOTAUpdate').and.returnValue(
        throwError(() => new HttpErrorResponse({ status: 403, error: { message: 'Press the BOOT button to unlock OTA for 120 seconds' } }))
      );
      component.otaUpdate(createFile('esp-miner-mcn16r2.bin'), '312');
      expect(component.updateStatus).toBe('error');
      expect(component.updateMessage).toContain('Press the BOOT button');
    });

    it('blocks legacy firmware upload when the unlock expires during confirmation', () => {
      info.next({ ...info.value, otaUnlockRemaining: 1 });
      const upload = spyOn(systemService, 'performOTAUpdate');
      const error = spyOn(toastrService, 'error');
      component.otaUpdate(createFile('esp-miner.bin'), '312');
      expect(component.firmwareCompatibilityModal?.isVisible).toBeTrue();

      info.next({ ...info.value, otaUnlockRemaining: 0 });
      component.confirmLegacyFirmwareUpdate();

      expect(upload).not.toHaveBeenCalled();
      expect(error).toHaveBeenCalledWith('Press the BOOT button to unlock updates for 120 seconds.');
      expect(component.pendingFirmwareFile).toBeNull();
      expect(component.firmwareCompatibilityModal?.isVisible).toBeFalse();
    });

    it('preserves the displayed protection setting when disabling is rejected', () => {
      const response = new Subject<any>();
      const update = spyOn(TestBed.inject(SystemApiService), 'updateSystem').and.returnValue(response);
      info.next({ ...info.value, otaUnlockRemaining: 1 });
      fixture.detectChanges();
      const checkbox: HTMLInputElement = fixture.nativeElement.querySelector('#otaButtonRequired');
      checkbox.checked = false;
      checkbox.dispatchEvent(new Event('change'));
      fixture.detectChanges();
      expect(update).toHaveBeenCalledWith('', { otaButtonRequired: 0 });
      response.error(new HttpErrorResponse({ status: 403 }));
      fixture.detectChanges();
      expect(checkbox.checked).toBeTrue();
    });

    it('keeps the shared checkbox selected value on success before live data refreshes', () => {
      const response = new Subject<any>();
      const update = spyOn(TestBed.inject(SystemApiService), 'updateSystem').and.returnValue(response);
      info.next({ ...info.value, otaUnlockRemaining: 120 });
      fixture.detectChanges();
      const checkbox: HTMLInputElement = fixture.nativeElement.querySelector('#otaButtonRequired');
      expect(checkbox.closest('app-checkbox')).not.toBeNull();
      checkbox.click();
      fixture.detectChanges();
      expect(update).toHaveBeenCalledOnceWith('', { otaButtonRequired: 0 });
      expect(checkbox.checked).toBeFalse();
      expect(checkbox.disabled).toBeTrue();
      checkbox.click();
      expect(update).toHaveBeenCalledTimes(1);
      response.next({});
      response.complete();
      fixture.detectChanges();
      expect(checkbox.checked).toBeFalse();
      expect(checkbox.disabled).toBeFalse();
      info.next({ ...info.value, otaUnlockRemaining: 119 });
      fixture.detectChanges();
      expect(checkbox.checked).toBeFalse();
      expect(checkbox.disabled).toBeFalse();
      info.next({ ...info.value, otaButtonRequired: 0 });
      fixture.detectChanges();
      expect(checkbox.checked).toBeFalse();
    });

    it('restores the checkbox after a failed request and respects an expired unlock', () => {
      const response = new Subject<any>();
      spyOn(TestBed.inject(SystemApiService), 'updateSystem').and.returnValue(response);
      info.next({ ...info.value, otaUnlockRemaining: 1 });
      fixture.detectChanges();
      const checkbox: HTMLInputElement = fixture.nativeElement.querySelector('#otaButtonRequired');
      checkbox.click();
      fixture.detectChanges();
      expect(checkbox.checked).toBeFalse();
      info.next({ ...info.value, otaUnlockRemaining: 0 });
      response.error(new HttpErrorResponse({ status: 403 }));
      fixture.detectChanges();
      expect(checkbox.checked).toBeTrue();
      expect(checkbox.disabled).toBeTrue();
    });

    it('immediately locks uploads when protection is enabled successfully', () => {
      spyOn(TestBed.inject(SystemApiService), 'updateSystem').and.returnValue(of({} as any));
      info.next({ ...info.value, otaButtonRequired: 0 });
      fixture.detectChanges();
      const checkbox: HTMLInputElement = fixture.nativeElement.querySelector('#otaButtonRequired');
      checkbox.click();
      fixture.detectChanges();
      expect(checkbox.checked).toBeTrue();
      expect(checkbox.disabled).toBeTrue();
      expect(component.otaLocked).toBeTrue();
      expect(fixture.nativeElement.querySelector('button[aria-label="Browse firmware"]').disabled).toBeTrue();
      info.next({ ...info.value });
      fixture.detectChanges();
      expect(checkbox.checked).toBeTrue();
      expect(checkbox.disabled).toBeTrue();
      expect(component.otaLocked).toBeTrue();
      info.next({ ...info.value, otaButtonRequired: 1, otaUnlockRemaining: 120 });
      fixture.detectChanges();
      expect(component.otaLocked).toBeTrue();
      info.next({ ...info.value, otaButtonRequired: 1, otaUnlockRemaining: 0 });
      fixture.detectChanges();
      expect(checkbox.checked).toBeTrue();
      expect(component.otaLocked).toBeTrue();
      info.next({ ...info.value, otaUnlockRemaining: 120 });
      fixture.detectChanges();
      expect(component.otaLocked).toBeFalse();
      expect(checkbox.disabled).toBeFalse();
    });
  });

  describe('getHttpErrorMessage', () => {
    it('should format HttpErrorResponse with status 0 as network error', () => {
      const err = new HttpErrorResponse({ status: 0, statusText: 'Unknown Error' });
      const msg = getHttpErrorMessage(err);
      expect(msg).toBe('Network error or connection lost. The device may have restarted or disconnected.');
    });

    it('should format HttpErrorResponse with string error body', () => {
      const err = new HttpErrorResponse({ status: 500, error: 'Write Error' });
      const msg = getHttpErrorMessage(err);
      expect(msg).toBe('Write Error');
    });

    it('should format HttpErrorResponse with JSON error body containing message', () => {
      const err = new HttpErrorResponse({ status: 500, error: { message: 'Out of flash memory' } });
      const msg = getHttpErrorMessage(err);
      expect(msg).toBe('Out of flash memory');
    });

    it('should format HttpErrorResponse with ProgressEvent error body', () => {
      const progressEvent = new ProgressEvent('error');
      const err = new HttpErrorResponse({ status: 500, error: progressEvent, statusText: 'Server Error' });
      const msg = getHttpErrorMessage(err);
      expect(msg).toBe('Upload failed: network error or connection closed.');
    });

    it('should format generic Error object message', () => {
      const err = new Error('Disk full');
      const msg = getHttpErrorMessage(err);
      expect(msg).toBe('Disk full');
    });

    it('should return string directly', () => {
      const msg = getHttpErrorMessage('Custom direct string error');
      expect(msg).toBe('Custom direct string error');
    });

    it('should return fallback message for null/undefined/other types', () => {
      expect(getHttpErrorMessage(null)).toBe('An unknown error occurred.');
      expect(getHttpErrorMessage(undefined)).toBe('An unknown error occurred.');
      expect(getHttpErrorMessage(123)).toBe('An unknown error occurred.');
    });

    it('should append device URI if provided', () => {
      const err = new HttpErrorResponse({ status: 500, error: 'Write Error' });
      const msg = getHttpErrorMessage(err, '192.168.1.10');
      expect(msg).toBe('Write Error (Device: 192.168.1.10)');
    });
  });

  describe('verifyFirmware', () => {
    const sha = 'ab'.repeat(32);
    let githubService: GithubUpdateService;

    const release = (digest?: string | null, filename = 'esp-miner-mcn16r8.bin'): GithubRelease => ({
      id: 1,
      tag_name: 'v2.13.0',
      name: 'v2.13.0',
      html_url: 'https://github.com/r3mko/esp-miner-lv07/releases/tag/v2.13.0',
      prerelease: false,
      assets: [{ name: filename, browser_download_url: '', digest }]
    });

    beforeEach(() => {
      spyOn(TestBed.inject(SystemApiService), 'getFirmwareChecksum').and.returnValue(
        of({ partition: 'ota_0', version: 'v2.13.0', size: 1024, sha256: sha })
      );
      githubService = TestBed.inject(GithubUpdateService);
    });

    it('should report a match when the release digest equals the device checksum', () => {
      const spy = spyOn(githubService, 'getReleaseByTag').and.returnValue(of(release(`sha256:${sha.toUpperCase()}`)));
      component.verifyFirmware('302');
      expect(spy).toHaveBeenCalledWith('v2.13.0');
      expect(component.verifyStatus).toBe('match');
      expect(component.releaseChecksum).toBe(sha);
      expect(component.verifyReleaseUrl).toBe(release().html_url);
    });

    for (const boardVersion of ['312', '302']) {
      it(`should verify only the compatible module firmware for board ${boardVersion}`, () => {
        const expectedFilename = boardVersion === '312' ? 'esp-miner-mcn16r2.bin' : 'esp-miner-mcn16r8.bin';
        const otherFilename = boardVersion === '312' ? 'esp-miner-mcn16r8.bin' : 'esp-miner-mcn16r2.bin';
        const mixedRelease = release(`sha256:${'cd'.repeat(32)}`, otherFilename);
        mixedRelease.assets.push(
          { name: 'esp-miner.bin', browser_download_url: '', digest: `sha256:${'ef'.repeat(32)}` },
          { name: expectedFilename, browser_download_url: '', digest: `sha256:${sha}` },
        );
        spyOn(githubService, 'getReleaseByTag').and.returnValue(of(mixedRelease));

        component.verifyFirmware(boardVersion);

        expect(component.verifyStatus).toBe('match');
        expect(component.releaseChecksum).toBe(sha);
      });
    }

    it('should report a mismatch when the digests differ', () => {
      spyOn(githubService, 'getReleaseByTag').and.returnValue(of(release(`sha256:${'cd'.repeat(32)}`)));
      component.verifyFirmware('302');
      expect(component.verifyStatus).toBe('mismatch');
    });

    it('should report no-digest when the release asset has no digest', () => {
      spyOn(githubService, 'getReleaseByTag').and.returnValue(of(release(null)));
      component.verifyFirmware('302');
      expect(component.verifyStatus).toBe('no-digest');
    });

    it('should not verify against legacy or incompatible firmware when the compatible asset is missing', () => {
      const incompatibleRelease = release(`sha256:${sha}`);
      incompatibleRelease.assets.push({ name: 'esp-miner.bin', browser_download_url: '', digest: `sha256:${sha}` });
      spyOn(githubService, 'getReleaseByTag').and.returnValue(of(incompatibleRelease));

      component.verifyFirmware('312');

      expect(component.verifyStatus).toBe('no-digest');
      expect(component.releaseChecksum).toBeNull();
    });

    it('should report no-release when the tag does not exist', () => {
      spyOn(githubService, 'getReleaseByTag').and.returnValue(throwError(() => new HttpErrorResponse({ status: 404 })));
      component.verifyFirmware('302');
      expect(component.verifyStatus).toBe('no-release');
    });

    it('should report an error for other failures', () => {
      spyOn(githubService, 'getReleaseByTag').and.returnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
      component.verifyFirmware('302');
      expect(component.verifyStatus).toBe('error');
    });
  });

  describe('GitHub privacy warning', () => {
    let localStorageService: LocalStorageService;

    beforeEach(() => {
      localStorageService = TestBed.inject(LocalStorageService);
      spyOn(localStorageService, 'getBool').and.returnValue(false);
      spyOn(localStorageService, 'setBool');
    });

    it('should retain the selected board while waiting for verification consent', () => {
      const verifySpy = spyOn(component, 'verifyFirmware');

      component.handleFirmwareVerify('312');

      expect(verifySpy).not.toHaveBeenCalled();
      expect(component.privacyModal?.isVisible).toBeTrue();

      component.continueReleaseCheck(false);

      expect(verifySpy).toHaveBeenCalledOnceWith('312');
      expect(component.checkLatestRelease).toBeFalse();
      expect(component.privacyModal?.isVisible).toBeFalse();
      expect(localStorageService.setBool).not.toHaveBeenCalled();
    });

    it('should still check releases and remember consent when requested', () => {
      component.handleReleaseCheck();

      expect(component.checkLatestRelease).toBeFalse();
      expect(component.privacyModal?.isVisible).toBeTrue();

      component.continueReleaseCheck(true);

      expect(component.checkLatestRelease).toBeTrue();
      expect(localStorageService.setBool).toHaveBeenCalledOnceWith('IGNORE_RELEASE_CHECK_WARNING', true);
    });

    it('should verify immediately when the privacy warning was previously dismissed', () => {
      (localStorageService.getBool as jasmine.Spy).and.returnValue(true);
      const verifySpy = spyOn(component, 'verifyFirmware');

      component.handleFirmwareVerify('302');

      expect(verifySpy).toHaveBeenCalledOnceWith('302');
      expect(component.privacyModal?.isVisible).toBeFalse();
    });
  });
});
