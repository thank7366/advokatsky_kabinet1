package com.horror.watcher.entity;

import com.horror.watcher.registry.ModEffects;
import net.minecraft.core.BlockPos;
import net.minecraft.sounds.SoundEvents;
import net.minecraft.sounds.SoundSource;
import net.minecraft.world.effect.MobEffectInstance;
import net.minecraft.world.entity.EntityType;
import net.minecraft.world.entity.PathfinderMob;
import net.minecraft.world.entity.ai.attributes.AttributeSupplier;
import net.minecraft.world.entity.ai.attributes.Attributes;
import net.minecraft.world.entity.ai.goal.LookAtPlayerGoal;
import net.minecraft.world.entity.ai.goal.RandomLookAroundGoal;
import net.minecraft.world.entity.ai.goal.WaterAvoidingRandomStrollGoal;
import net.minecraft.world.entity.ai.goal.target.NearestAttackableTargetGoal;
import net.minecraft.world.entity.player.Player;
import net.minecraft.world.level.Level;
import net.minecraft.world.level.block.DoorBlock;
import net.minecraft.world.phys.Vec3;

public class WatcherEntity extends PathfinderMob {
    private int ageTicks;
    private int visibleTicks;
    private int blinkCooldown = 100;
    private int contactCooldown;
    private int doorKnockCooldown = 160;
    private int caveSoundCooldown = 100;

    public WatcherEntity(EntityType<? extends PathfinderMob> type, Level level) {
        super(type, level);
        setPersistenceRequired();
        this.goalSelector.addGoal(4, new WaterAvoidingRandomStrollGoal(this, 0.75D));
        this.goalSelector.addGoal(7, new LookAtPlayerGoal(this, Player.class, 32.0F));
        this.goalSelector.addGoal(8, new RandomLookAroundGoal(this));
        this.targetSelector.addGoal(1, new NearestAttackableTargetGoal<>(this, Player.class, true));
    }

    public static AttributeSupplier.Builder createAttributes() {
        return PathfinderMob.createMobAttributes().add(Attributes.MAX_HEALTH, 20.0).add(Attributes.MOVEMENT_SPEED, 0.28).add(Attributes.FOLLOW_RANGE, 48.0);
    }

    @Override public void tick() {
        super.tick();
        if (level().isClientSide) return;
        ageTicks++;
        // The Watcher is active from world day 1; later days intensify its behaviour.
        int day = Math.max(1, (int) (level().getDayTime() / 24000L) + 1);
        int stage = Math.min(day, 5);
        if (blinkCooldown > 0) blinkCooldown--;
        if (contactCooldown > 0) contactCooldown--;
        if (doorKnockCooldown > 0) doorKnockCooldown--;
        if (caveSoundCooldown > 0) caveSoundCooldown--;

        Player target = level().getNearestPlayer(this, 48.0);
        if (target == null || !target.isAlive()) { discard(); return; }
        Vec3 toMe = position().subtract(target.position()).normalize();
        double facing = target.getLookAngle().normalize().dot(toMe);
        if (facing > 0.30) {
            setInvisible(true);
            visibleTicks = 0;
            getNavigation().stop();
            if (ageTicks % Math.max(25, 75 - stage * 10) == 0 && random.nextInt(Math.max(2, 7 - stage)) == 0) { teleportBehind(target, 9 + random.nextInt(5)); playCaveSound(); }
        } else {
            double distance = distanceToSqr(target);
            if (distance > 12 * 12) {
                Vec3 flank = target.position().subtract(target.getLookAngle().normalize().scale(7));
                getNavigation().moveTo(flank.x, target.getY(), flank.z, 0.82D + stage * 0.06D);
            } else if (distance > 4 * 4) getNavigation().moveTo(target, 0.78D + stage * 0.07D);
            else { getNavigation().stop(); getLookControl().setLookAt(target, 30.0F, 30.0F); }
            if (ageTicks % Math.max(80, 270 - stage * 35) == 0 && distance > 8 * 8 && random.nextInt(Math.max(2, 7 - stage)) == 0) teleportBehind(target, 6 + random.nextInt(4));
            if (blinkCooldown == 0 && random.nextInt(100) < 2 + stage * 2) {
                visibleTicks = 8; setInvisible(false); blinkCooldown = Math.max(45, 220 - stage * 25) + random.nextInt(100);
                level().playSound(null, blockPosition(), SoundEvents.PHANTOM_FLAP, SoundSource.HOSTILE, 0.45f, 0.65f);
            }
        }
        if (visibleTicks > 0 && --visibleTicks == 0) setInvisible(true);
        if (distanceToSqr(target) < 9 && contactCooldown == 0 && visibleTicks > 0) {
            target.addEffect(new MobEffectInstance(ModEffects.PARANOIA.get(), 600, 0, false, false, true));
            contactCooldown = 600;
        }
        if (caveSoundCooldown == 0) {
            if (distanceToSqr(target) < 32 * 32 && random.nextInt(4) == 0) playCaveSound();
            caveSoundCooldown = Math.max(65, 330 - stage * 45) + random.nextInt(120);
        }
        if (doorKnockCooldown == 0) { tryKnockAtNearbyDoor(target); doorKnockCooldown = Math.max(90, 430 - stage * 55) + random.nextInt(140); }
        if (ageTicks > 20 * 60 * 8) discard();
    }

    private void playCaveSound() {
        level().playSound(null, blockPosition(), SoundEvents.AMBIENT_CAVE.value(), SoundSource.HOSTILE, 0.55f, 0.75f + random.nextFloat() * 0.35f);
    }

    private void tryKnockAtNearbyDoor(Player target) {
        BlockPos center = target.blockPosition();
        BlockPos chosen = null;
        double best = Double.MAX_VALUE;
        for (BlockPos pos : BlockPos.betweenClosed(center.offset(-9, -3, -9), center.offset(9, 3, 9))) {
            if (level().getBlockState(pos).getBlock() instanceof DoorBlock) {
                double d = pos.distToCenterSqr(target.getX(), target.getY(), target.getZ());
                if (d < best && d > 4.0) { best = d; chosen = pos.immutable(); }
            }
        }
        if (chosen != null && random.nextFloat() < 0.65f)
            level().playSound(null, chosen, SoundEvents.ZOMBIE_ATTACK_WOODEN_DOOR, SoundSource.HOSTILE, 0.45f, 0.85f + random.nextFloat() * 0.25f);
    }

    private void teleportBehind(Player player, int blocks) {
        Vec3 p = player.position().subtract(player.getLookAngle().normalize().scale(blocks));
        BlockPos base = BlockPos.containing(p.x, player.getY(), p.z);
        for (int dy = 1; dy >= -2; dy--) {
            BlockPos pos = base.offset(0, dy, 0);
            if (level().getBlockState(pos).isAir() && level().getBlockState(pos.above()).isAir() && level().getBlockState(pos.below()).isSolid()) {
                teleportTo(pos.getX() + 0.5, pos.getY(), pos.getZ() + 0.5); return;
            }
        }
    }

    @Override public boolean hurt(net.minecraft.world.damagesource.DamageSource source, float amount) { return false; }
}
