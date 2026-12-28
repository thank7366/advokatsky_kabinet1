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
import net.minecraft.world.entity.player.Player;
import net.minecraft.world.level.Level;
import net.minecraft.world.phys.Vec3;

public class WatcherEntity extends PathfinderMob {
    private int ageTicks;
    private int visibleTicks;
    private int blinkCooldown = 100;
    private int contactCooldown;

    public WatcherEntity(EntityType<? extends PathfinderMob> type, Level level) {
        super(type, level);
        setNoAi(true);
        setPersistenceRequired();
        setInvisible(true);
    }

    public static AttributeSupplier.Builder createAttributes() {
        return PathfinderMob.createMobAttributes()
                .add(Attributes.MAX_HEALTH, 20.0D)
                .add(Attributes.MOVEMENT_SPEED, 0.0D)
                .add(Attributes.FOLLOW_RANGE, 48.0D);
    }

    @Override
    public void tick() {
        super.tick();
        if (level().isClientSide) return;

        ageTicks++;
        if (blinkCooldown > 0) blinkCooldown--;
        if (contactCooldown > 0) contactCooldown--;

        Player target = level().getNearestPlayer(this, 48.0D);
        if (target == null || !target.isAlive()) {
            discard();
            return;
        }

        Vec3 toWatcher = position().subtract(target.position()).normalize();
        double lookDot = target.getLookAngle().normalize().dot(toWatcher);

        // When the player looks toward it, it vanishes and relocates behind them.
        if (lookDot > 0.30D) {
            setInvisible(true);
            visibleTicks = 0;
            if (ageTicks % 10 == 0) teleportBehind(target, 7 + random.nextInt(5));
        } else {
            Vec3 behind = target.position().subtract(target.getLookAngle().normalize().scale(8.0D));
            if (distanceToSqr(target) > 100.0D || ageTicks % 50 == 0) {
                teleportTo(behind.x, target.getY(), behind.z);
            }

            // Brief 8-tick appearance, only while outside the player's forward view.
            if (blinkCooldown == 0 && random.nextInt(100) < 3) {
                visibleTicks = 8;
                setInvisible(false);
                blinkCooldown = 100 + random.nextInt(180);
                level().playSound(null, blockPosition(), SoundEvents.PHANTOM_FLAP,
                        SoundSource.HOSTILE, 0.45F, 0.65F);
            }
        }

        if (visibleTicks > 0) {
            visibleTicks--;
            if (visibleTicks == 0) setInvisible(true);
        }

        if (distanceToSqr(target) < 9.0D && contactCooldown == 0 && visibleTicks > 0) {
            target.addEffect(new MobEffectInstance(ModEffects.PARANOIA.get(), 600, 0, false, false, true));
            contactCooldown = 600;
        }

        if (ageTicks % 100 == 0 && distanceToSqr(target) < 400.0D) {
            level().playSound(null, blockPosition(), SoundEvents.AMBIENT_CAVE.value(),
                    SoundSource.HOSTILE, 0.35F, 0.75F + random.nextFloat() * 0.2F);
        }

        if (ageTicks > 20 * 60 * 8) discard();
    }

    private void teleportBehind(Player player, int blocks) {
        Vec3 behind = player.position().subtract(player.getLookAngle().normalize().scale(blocks));
        BlockPos base = BlockPos.containing(behind.x, player.getY(), behind.z);

        for (int dy = 1; dy >= -2; dy--) {
            BlockPos candidate = base.offset(0, dy, 0);
            if (level().getBlockState(candidate).isAir()
                    && level().getBlockState(candidate.above()).isAir()
                    && level().getBlockState(candidate.below()).isSolid()) {
                teleportTo(candidate.getX() + 0.5D, candidate.getY(), candidate.getZ() + 0.5D);
                return;
            }
        }
        teleportTo(behind.x, behind.y, behind.z);
    }

    @Override
    public boolean hurt(net.minecraft.world.damagesource.DamageSource source, float amount) {
        return false;
    }
}
