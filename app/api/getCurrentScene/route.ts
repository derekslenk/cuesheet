import { NextResponse } from 'next/server';
import { getOBSClient } from '../../../lib/obsClient';
import type { ObsClient } from '@/types/obsClient';

export async function GET() {
  try {
    const obsClient: ObsClient = await getOBSClient();
    
    // Get the current program scene
    const response = await obsClient.call('GetCurrentProgramScene');
    const { currentProgramSceneName } = response;

    // Preview only exists in Studio Mode; null otherwise (the deck's tally reads it).
    const { studioModeEnabled } = await obsClient.call('GetStudioModeEnabled');
    const previewSceneName = studioModeEnabled
      ? (await obsClient.call('GetCurrentPreviewScene')).currentPreviewSceneName
      : null;

    return NextResponse.json({
      success: true,
      data: { sceneName: currentProgramSceneName, previewSceneName },
      message: 'Current scene retrieved successfully'
    });
  } catch (obsError) {
    console.error('OBS WebSocket error:', obsError);
    return NextResponse.json(
      { 
        success: false, 
        error: 'Failed to get current scene from OBS',
        details: obsError instanceof Error ? obsError.message : 'Unknown error'
      },
      { status: 500 }
    );
  }
}